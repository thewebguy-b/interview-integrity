/// Windows platform scanner using winapi crate (compatible with GNU and MSVC toolchains).
///
/// # APIs used
///
/// - `EnumWindows` — iterates all top-level windows.
/// - `IsWindowVisible` — checks visibility.
/// - `GetWindowLongW(GWL_EXSTYLE)` — reads WS_EX_TOPMOST for always-on-top.
/// - `GetWindowThreadProcessId` — maps HWND to PID.
/// - `OpenProcess` + `GetModuleFileNameExW` — gets exe path.
/// - `GetWindowDisplayAffinity` — reads WDA_* constant for capture exclusion.
///
/// # Cross-process GetWindowDisplayAffinity behavior
///
/// On Windows 10/11, `GetWindowDisplayAffinity` supports querying windows from any
/// process at the same or lower privilege/integrity level (it returns `TRUE` and the
/// window's actual `WDA_*` value, including `WDA_EXCLUDEFROMCAPTURE` = `0x11`).
///
/// When querying an elevated, system, or UIPI-protected process, `GetWindowDisplayAffinity`
/// returns `FALSE` (`0`):
/// - `GetLastError() == 5` (`ERROR_ACCESS_DENIED`) -> `ObservedValue::PermissionDenied`
/// - Any other `FALSE` return -> `ObservedValue::Unknown`
///
/// A `FALSE` return is NEVER mapped to `CaptureAffinity::None`.
/// See docs/PLATFORM_LIMITATIONS.md for the full analysis.

use anyhow::Result;
use chrono::Utc;
use event_schema::{
    CapabilityStatus, CaptureAffinity, ObservedValue, Platform, PlatformCapabilities,
    ScanResult, ScannerError, ScannerErrorType, WindowObservation, SCHEMA_VERSION,
};

pub fn scan_platform() -> Result<ScanResult> {
    #[cfg(target_os = "windows")]
    {
        scan_windows_impl()
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(ScanResult {
            schema_version: SCHEMA_VERSION,
            timestamp: Utc::now(),
            platform: Platform::Windows,
            scanner_version: env!("CARGO_PKG_VERSION").to_string(),
            observations: vec![],
            scanner_errors: vec![ScannerError {
                error_type: ScannerErrorType::ApiUnsupported,
                message: "Windows scanner module compiled on non-Windows target".into(),
                window_id: None,
                api_call: None,
                os_error_code: None,
            }],
            capabilities: windows_capabilities(),
            foreground_window_id: None,
        })
    }
}

fn windows_capabilities() -> PlatformCapabilities {
    PlatformCapabilities {
        capture_affinity_inspection: CapabilityStatus::Supported,
        executable_hash_reading: CapabilityStatus::Supported,
        opacity_inspection: CapabilityStatus::Unsupported,
        owner_process_inspection: CapabilityStatus::Supported,
        always_on_top_inspection: CapabilityStatus::Supported,
    }
}

#[cfg(target_os = "windows")]
fn scan_windows_impl() -> Result<ScanResult> {
    use winapi::um::winuser::{GetAncestor, GetForegroundWindow, GA_ROOT};

    let (observations, errors) = enumerate_windows();
    let fg_hwnd = unsafe { GetForegroundWindow() };
    let root_fg_hwnd = if fg_hwnd.is_null() {
        fg_hwnd
    } else {
        let ancestor = unsafe { GetAncestor(fg_hwnd, GA_ROOT) };
        if ancestor.is_null() { fg_hwnd } else { ancestor }
    };
    let foreground_window_id = if root_fg_hwnd.is_null() {
        None
    } else {
        Some(format!("hwnd-{:#010x}", root_fg_hwnd as isize as u64))
    };

    Ok(ScanResult {
        schema_version: SCHEMA_VERSION,
        timestamp: Utc::now(),
        platform: Platform::Windows,
        scanner_version: env!("CARGO_PKG_VERSION").to_string(),
        observations,
        scanner_errors: errors,
        capabilities: windows_capabilities(),
        foreground_window_id,
    })
}

#[cfg(target_os = "windows")]
fn enumerate_windows() -> (Vec<WindowObservation>, Vec<ScannerError>) {
    use std::collections::HashMap;
    use winapi::shared::minwindef::{BOOL, LPARAM};
    use winapi::shared::windef::HWND;
    use winapi::um::winuser::EnumWindows;

    struct Collector {
        hwnds: Vec<isize>,
    }

    unsafe extern "system" fn callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let collector = &mut *(lparam as *mut Collector);
        collector.hwnds.push(hwnd as isize);
        1 // TRUE: continue
    }

    let mut collector = Collector { hwnds: Vec::new() };
    let ok = unsafe {
        EnumWindows(Some(callback), &mut collector as *mut _ as LPARAM)
    };

    let mut observations = Vec::new();
    let mut errors: Vec<ScannerError> = Vec::new();

    if ok == 0 {
        let err_code = unsafe { winapi::um::errhandlingapi::GetLastError() };
        errors.push(ScannerError {
            error_type: ScannerErrorType::EnumerationFailed,
            message: format!(
                "EnumWindows failed with OS error {}. Partial results may follow.",
                err_code
            ),
            window_id: None,
            api_call: Some("EnumWindows".into()),
            os_error_code: Some(err_code as i32),
        });
    }

    let mut exe_cache: HashMap<u32, Option<String>> = HashMap::new();
    let mut hash_cache: HashMap<String, ObservedValue<String>> = HashMap::new();
    let mut trust_cache: HashMap<String, ObservedValue<bool>> = HashMap::new();

    for hwnd_raw in collector.hwnds {
        let hwnd = hwnd_raw as winapi::shared::windef::HWND;
        let window_id = format!("hwnd-{:#010x}", hwnd_raw as u64);

        match observe_window(hwnd, &mut exe_cache, &mut hash_cache, &mut trust_cache) {
            Ok(obs) => observations.push(obs),
            Err(e) => {
                errors.push(ScannerError {
                    error_type: ScannerErrorType::Unknown,
                    message: format!("Error processing {}: {}", window_id, e),
                    window_id: Some(window_id),
                    api_call: None,
                    os_error_code: None,
                });
            }
        }
    }

    (observations, errors)
}

#[cfg(target_os = "windows")]
fn observe_window(
    hwnd: winapi::shared::windef::HWND,
    exe_cache: &mut std::collections::HashMap<u32, Option<String>>,
    hash_cache: &mut std::collections::HashMap<String, ObservedValue<String>>,
    trust_cache: &mut std::collections::HashMap<String, ObservedValue<bool>>,
) -> Result<WindowObservation> {
    use winapi::um::winuser::{
        GetWindowLongW, GetWindowThreadProcessId, IsWindowVisible, GWL_EXSTYLE,
        WS_EX_TOPMOST,
    };

    let window_id = format!("hwnd-{:#010x}", hwnd as u64);
    let is_visible = unsafe { IsWindowVisible(hwnd) != 0 };

    let ex_style = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32;
    let always_on_top = ObservedValue::Confirmed((ex_style & WS_EX_TOPMOST) != 0);

    let mut pid: u32 = 0;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };

    let exe_path_opt = exe_cache
        .entry(pid)
        .or_insert_with(|| query_exe_path(pid))
        .clone();

    let (process_name, executable_path, executable_hash, authenticode_verified) = match exe_path_opt {
        Some(ref path) => {
            let raw_name = std::path::Path::new(path)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .trim()
                .to_lowercase();
            let proc_obs = if raw_name.is_empty() || raw_name == ".exe" || raw_name == "unknown" {
                ObservedValue::Unknown
            } else {
                ObservedValue::Confirmed(raw_name)
            };
            if is_visible {
                let hash = hash_cache
                    .entry(path.clone())
                    .or_insert_with(|| compute_file_sha256(path))
                    .clone();
                let trusted = trust_cache
                    .entry(path.clone())
                    .or_insert_with(|| verify_authenticode(path))
                    .clone();
                (
                    proc_obs,
                    Some(ObservedValue::Confirmed(path.clone())),
                    hash,
                    Some(trusted),
                )
            } else {
                (
                    proc_obs,
                    Some(ObservedValue::Confirmed(path.clone())),
                    ObservedValue::Unknown,
                    None,
                )
            }
        }
        None => (
            ObservedValue::PermissionDenied,
            Some(ObservedValue::PermissionDenied),
            ObservedValue::PermissionDenied,
            Some(ObservedValue::PermissionDenied),
        ),
    };

    let capture_affinity = read_capture_affinity(hwnd);
    let window_title = Some(read_window_title(hwnd));

    Ok(WindowObservation {
        window_id,
        process_name,
        window_title,
        executable_hash,
        executable_path,
        authenticode_verified,
        capture_affinity,
        always_on_top,
        opacity: ObservedValue::Unsupported,
        owner_process_id: ObservedValue::Confirmed(pid),
        is_visible: ObservedValue::Confirmed(is_visible),
        source_api: "EnumWindows/GetWindowLongW/GetWindowTextW/GetWindowDisplayAffinity/WinVerifyTrust".into(),
    })
}

#[cfg(target_os = "windows")]
fn read_window_title(hwnd: winapi::shared::windef::HWND) -> ObservedValue<String> {
    use winapi::um::winuser::{GetWindowTextLengthW, GetWindowTextW};

    let len = unsafe { GetWindowTextLengthW(hwnd) };
    if len <= 0 {
        return ObservedValue::Confirmed(String::new());
    }

    // Cap buffer at 512 UTF-16 code units to keep telemetry compact.
    let cap = (len as usize).min(512) + 1;
    let mut buf = vec![0u16; cap];
    let copied = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
    if copied <= 0 {
        return ObservedValue::Confirmed(String::new());
    }

    let raw = String::from_utf16_lossy(&buf[..copied as usize]);
    let trimmed = raw.trim().to_string();
    let truncated: String = trimmed.chars().take(200).collect();
    ObservedValue::Confirmed(truncated)
}

#[cfg(target_os = "windows")]
fn query_exe_path(pid: u32) -> Option<String> {
    use winapi::um::handleapi::CloseHandle;
    use winapi::um::processthreadsapi::OpenProcess;
    use winapi::um::psapi::GetModuleFileNameExW;
    use winapi::um::winnt::PROCESS_QUERY_LIMITED_INFORMATION;

    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let mut buf = vec![0u16; 1024];
        let len = GetModuleFileNameExW(
            handle,
            std::ptr::null_mut(),
            buf.as_mut_ptr(),
            buf.len() as u32,
        );
        CloseHandle(handle);
        if len == 0 {
            return None;
        }
        Some(String::from_utf16_lossy(&buf[..len as usize]))
    }
}

/// Reads WDA_* for this window via `GetWindowDisplayAffinity`.
///
/// Cross-process queries are supported from any process at the same or lower
/// privilege level. A `FALSE` return is mapped to `PermissionDenied` (for
/// `ERROR_ACCESS_DENIED`) or `Unknown`, never `CaptureAffinity::None`.
#[cfg(target_os = "windows")]
fn read_capture_affinity(hwnd: winapi::shared::windef::HWND) -> ObservedValue<CaptureAffinity> {
    // GetWindowDisplayAffinity is in user32.dll; declare it manually for winapi crate.
    use winapi::shared::minwindef::UINT;
    use winapi::shared::windef::HWND as HWND_T;
    use winapi::um::errhandlingapi::GetLastError;

    extern "system" {
        fn GetWindowDisplayAffinity(hWnd: HWND_T, pdwAffinity: *mut UINT) -> winapi::shared::minwindef::BOOL;
    }

    const WDA_NONE: u32 = 0x00000000;
    const WDA_MONITOR: u32 = 0x00000001;
    const WDA_EXCLUDEFROMCAPTURE: u32 = 0x00000011;

    let mut affinity: u32 = 0;
    let success = unsafe { GetWindowDisplayAffinity(hwnd, &mut affinity) };

    if success == 0 {
        let err = unsafe { GetLastError() };
        if err == 5 {
            // ERROR_ACCESS_DENIED — cross-process restriction.
            return ObservedValue::PermissionDenied;
        }
        log::debug!("GetWindowDisplayAffinity failed: OS error {}", err);
        return ObservedValue::Unknown;
    }

    let ca = match affinity {
        WDA_NONE => CaptureAffinity::None,
        WDA_MONITOR => CaptureAffinity::MonitorOnly,
        WDA_EXCLUDEFROMCAPTURE => CaptureAffinity::ExcludeFromCapture,
        other => CaptureAffinity::UnrecognizedValue(other),
    };

    ObservedValue::Confirmed(ca)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_scan_returns_valid_result() {
        let result = scan_platform().expect("scan should succeed");
        assert_eq!(result.schema_version, SCHEMA_VERSION);
        assert_eq!(result.platform, Platform::Windows);
        assert!(!result.scanner_version.is_empty());
        // Serializes without error.
        let json = serde_json::to_string(&result).expect("serialize");
        assert!(!json.is_empty());
    }

    #[test]
    fn test_capture_affinity_limitation_documented_in_capabilities() {
        let result = scan_platform().expect("scan");
        assert_eq!(
            result.capabilities.capture_affinity_inspection,
            CapabilityStatus::Supported,
            "Cross-process GetWindowDisplayAffinity is supported at same/lower privilege"
        );
    }

    #[test]
    fn test_window_ids_are_unique() {
        let result = scan_platform().expect("scan");
        let mut ids = std::collections::HashSet::new();
        for obs in &result.observations {
            assert!(
                ids.insert(obs.window_id.clone()),
                "Duplicate window_id: {}",
                obs.window_id
            );
        }
    }

    #[test]
    fn test_no_observation_has_fabricated_false_for_unknown() {
        let result = scan_platform().expect("scan");
        // Opacity must never be Confirmed(false) — it's Unsupported on Windows.
        for obs in &result.observations {
            assert!(
                !matches!(&obs.opacity, ObservedValue::Confirmed(_)),
                "Opacity should be Unsupported on Windows, not a fabricated value"
            );
        }
    }

    #[test]
    fn test_sha256_matches_nist_vector() {
        let mut dir = tempfile::tempdir().expect("tempdir");
        let file_path = dir.path().join("abc.txt");
        std::fs::write(&file_path, b"abc").expect("write");
        let digest = compute_file_sha256(file_path.to_str().unwrap());
        assert_eq!(
            digest,
            ObservedValue::Confirmed(
                "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".to_string()
            )
        );
        let _ = &mut dir;
    }
}

#[cfg(target_os = "windows")]
fn compute_file_sha256(path: &str) -> ObservedValue<String> {
    use std::io::Read;

    let mut file = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
            return ObservedValue::PermissionDenied;
        }
        Err(_) => return ObservedValue::Unknown,
    };

    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        match file.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => hasher.update(&buf[..n]),
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
                return ObservedValue::PermissionDenied;
            }
            Err(_) => return ObservedValue::Unknown,
        }
    }

    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{:02x}", b);
    }
    ObservedValue::Confirmed(hex)
}

#[cfg(target_os = "windows")]
fn verify_authenticode(path: &str) -> ObservedValue<bool> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::{null, null_mut};

    #[repr(C)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    #[repr(C)]
    struct WinTrustFileInfo {
        cb_struct: u32,
        pcwsz_file_path: *const u16,
        h_file: *mut std::ffi::c_void,
        pg_known_subject: *const Guid,
    }

    #[repr(C)]
    struct WinTrustData {
        cb_struct: u32,
        p_policy_callback_data: *mut std::ffi::c_void,
        p_sip_client_data: *mut std::ffi::c_void,
        dw_ui_choice: u32,
        fdw_revocation_checks: u32,
        dw_union_choice: u32,
        p_file: *mut WinTrustFileInfo,
        dw_state_action: u32,
        h_wvt_state_data: *mut std::ffi::c_void,
        pwsz_url_reference: *const u16,
        dw_prov_flags: u32,
        dw_ui_context: u32,
        p_signature_settings: *mut std::ffi::c_void,
    }

    #[link(name = "wintrust")]
    extern "system" {
        fn WinVerifyTrust(
            hwnd: winapi::shared::windef::HWND,
            pg_action_id: *mut Guid,
            p_wvt_data: *mut WinTrustData,
        ) -> i32;
    }

    // WINTRUST_ACTION_GENERIC_VERIFY_V2 {00AAC56B-CD44-11d0-8CC2-00C04FC295EE}
    let mut action_guid = Guid {
        data1: 0x00AAC56B,
        data2: 0xCD44,
        data3: 0x11d0,
        data4: [0x8C, 0xC2, 0x00, 0xC0, 0x4F, 0xC2, 0x95, 0xEE],
    };

    let wide_path: Vec<u16> = OsStr::new(path)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    let mut file_info = WinTrustFileInfo {
        cb_struct: std::mem::size_of::<WinTrustFileInfo>() as u32,
        pcwsz_file_path: wide_path.as_ptr(),
        h_file: null_mut(),
        pg_known_subject: null(),
    };

    const WTD_UI_NONE: u32 = 2;
    const WTD_REVOKE_NONE: u32 = 0;
    const WTD_CHOICE_FILE: u32 = 1;
    const WTD_STATEACTION_VERIFY: u32 = 1;
    const WTD_STATEACTION_CLOSE: u32 = 2;
    const WTD_CACHE_ONLY_URL_RETRIEVAL: u32 = 0x0000_1000;
    const INVALID_HANDLE: isize = -1;

    let mut trust_data = WinTrustData {
        cb_struct: std::mem::size_of::<WinTrustData>() as u32,
        p_policy_callback_data: null_mut(),
        p_sip_client_data: null_mut(),
        dw_ui_choice: WTD_UI_NONE,
        fdw_revocation_checks: WTD_REVOKE_NONE,
        dw_union_choice: WTD_CHOICE_FILE,
        p_file: &mut file_info,
        dw_state_action: WTD_STATEACTION_VERIFY,
        h_wvt_state_data: null_mut(),
        pwsz_url_reference: null(),
        dw_prov_flags: WTD_CACHE_ONLY_URL_RETRIEVAL,
        dw_ui_context: 0,
        p_signature_settings: null_mut(),
    };

    let status = unsafe {
        WinVerifyTrust(
            INVALID_HANDLE as winapi::shared::windef::HWND,
            &mut action_guid,
            &mut trust_data,
        )
    };

    // Always close WVT state handle to prevent leaks.
    trust_data.dw_state_action = WTD_STATEACTION_CLOSE;
    unsafe {
        WinVerifyTrust(
            INVALID_HANDLE as winapi::shared::windef::HWND,
            &mut action_guid,
            &mut trust_data,
        );
    }

    ObservedValue::Confirmed(status == 0)
}

#[cfg(target_os = "windows")]
struct Sha256 {
    state: [u32; 8],
    bit_len: u64,
    buffer: [u8; 64],
    buf_len: usize,
}

#[cfg(target_os = "windows")]
impl Sha256 {
    fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
            ],
            bit_len: 0,
            buffer: [0u8; 64],
            buf_len: 0,
        }
    }

    fn update(&mut self, data: &[u8]) {
        self.bit_len = self.bit_len.wrapping_add((data.len() as u64) * 8);
        let mut offset = 0;

        if self.buf_len > 0 {
            let take = (64 - self.buf_len).min(data.len());
            self.buffer[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            offset += take;
            if self.buf_len == 64 {
                let block = self.buffer;
                self.compress(&block);
                self.buf_len = 0;
            }
        }

        while offset + 64 <= data.len() {
            let block: [u8; 64] = data[offset..offset + 64].try_into().unwrap();
            self.compress(&block);
            offset += 64;
        }

        if offset < data.len() {
            let rem = data.len() - offset;
            self.buffer[..rem].copy_from_slice(&data[offset..]);
            self.buf_len = rem;
        }
    }

    fn finalize(mut self) -> [u8; 32] {
        self.buffer[self.buf_len] = 0x80;
        self.buf_len += 1;

        if self.buf_len > 56 {
            self.buffer[self.buf_len..64].fill(0);
            let block = self.buffer;
            self.compress(&block);
            self.buf_len = 0;
        }

        self.buffer[self.buf_len..56].fill(0);
        self.buffer[56..64].copy_from_slice(&self.bit_len.to_be_bytes());
        let block = self.buffer;
        self.compress(&block);

        let mut out = [0u8; 32];
        for (i, word) in self.state.iter().enumerate() {
            out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
        }
        out
    }

    fn compress(&mut self, block: &[u8; 64]) {
        const K: [u32; 64] = [
            0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
            0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
            0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
            0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
            0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
            0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
            0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
            0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
        ];

        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = self.state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = h.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        self.state[0] = self.state[0].wrapping_add(a);
        self.state[1] = self.state[1].wrapping_add(b);
        self.state[2] = self.state[2].wrapping_add(c);
        self.state[3] = self.state[3].wrapping_add(d);
        self.state[4] = self.state[4].wrapping_add(e);
        self.state[5] = self.state[5].wrapping_add(f);
        self.state[6] = self.state[6].wrapping_add(g);
        self.state[7] = self.state[7].wrapping_add(h);
    }
}
