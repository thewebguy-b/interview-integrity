# Platform Limitations & OS Security Boundaries

## 1. Windows Display Affinity (`GetWindowDisplayAffinity` / `SetWindowDisplayAffinity`)

### Cross-Process Inspection Behavior
`SetWindowDisplayAffinity` is a Win32 API used to control whether a window's content appears in screen shares, recordings, or screenshots (`WDA_EXCLUDEFROMCAPTURE` = `0x11` / `WDA_MONITOR` = `0x1`).

On Windows 10/11, `GetWindowDisplayAffinity` **supports cross-process queries from any process** running at the same or lower integrity/privilege level:
1. For windows owned by standard user-level processes, `GetWindowDisplayAffinity` returns `TRUE` and reports the actual `WDA_*` value (`WDA_NONE`, `WDA_MONITOR`, or `WDA_EXCLUDEFROMCAPTURE`).
2. For windows owned by elevated, system, or UIPI-protected processes (e.g., UAC prompts, admin terminals, security software), `GetWindowDisplayAffinity` returns `FALSE`:
   - `ERROR_ACCESS_DENIED` (`5`) is recorded as `permission_denied`.
   - Any other `FALSE` return is recorded as `unknown`.
3. A `FALSE` return is **never** mapped to `none`. When `captureAffinity` is `permission_denied` or `unknown`, the risk engine classifies the observation as `unverified` rather than `clear`.

---

## 2. Linux (Wayland vs. X11)

### Wayland Protocol Boundaries
Under modern Wayland compositors (GNOME Shell, Sway, KDE Plasma 6):
- Window coordinates, titles, and cross-client window enumerations are intentionally hidden from unprivileged clients for security and privacy.
- Screen sharing is mediated exclusively via `xdg-desktop-portal` with user authorization.
- Window metadata scanner fallback operates via compositors with protocol extensions (e.g. `wlr-foreign-toplevel-management`) or returns `unsupported` status without crashing.

### X11
- Window enumeration via `_NET_CLIENT_LIST` and `_NET_ACTIVE_WINDOW` is supported.
- Display affinity flags do not exist natively in the X11 protocol.

---

## 3. macOS (Screen Recording Permissions)
- Window lists can be retrieved via `CGWindowListCopyWindowInfo`.
- Window titles and process names require explicit candidate consent under **System Preferences > Security & Privacy > Screen Recording**.
- If permission is denied, macOS returns window bounds and window IDs, but redacts the `kCGWindowName` property.
