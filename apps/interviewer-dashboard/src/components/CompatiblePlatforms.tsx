import React from 'react';
import { ShieldCheck } from 'lucide-react';

interface PlatformItem {
  name: string;
  category: string;
  status: 'Verified' | 'Compatible';
  logo: React.ReactNode;
}

const PLATFORMS: PlatformItem[] = [
  {
    name: 'Zoom',
    category: 'Desktop & Web',
    status: 'Verified',
    logo: (
      <svg width="46" height="46" viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <rect x="4" y="4" width="40" height="40" rx="11" fill="#0B5CFF" />
        <path
          d="M12.5 18.5C12.5 17.12 13.62 16 15 16H25.5C27.43 16 29 17.57 29 19.5V29.5C29 30.88 27.88 32 26.5 32H16C14.07 32 12.5 30.43 12.5 28.5V18.5Z"
          fill="#FFFFFF"
        />
        <path
          d="M30.5 21.1L35.2 17.7C35.86 17.22 36.75 17.69 36.75 18.5V29.5C36.75 30.31 35.86 30.78 35.2 30.3L30.5 26.9V21.1Z"
          fill="#FFFFFF"
        />
      </svg>
    ),
  },
  {
    name: 'Microsoft Teams',
    category: 'Desktop & Web',
    status: 'Verified',
    logo: (
      <svg width="46" height="46" viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <circle cx="34.5" cy="15.5" r="4" fill="#5059C9" />
        <path
          d="M30 21.5C30 20.67 30.67 20 31.5 20H37.5C39.43 20 41 21.57 41 23.5V30.5C41 32.99 38.99 35 36.5 35C34.01 35 32 32.99 32 30.5V21.5H30Z"
          fill="#5059C9"
        />
        <circle cx="24.5" cy="13.5" r="5" fill="#7B83EB" />
        <path
          d="M15 21C15 19.9 15.9 19 17 19H30C31.1 19 32 19.9 32 21V31.5C32 35.64 28.64 39 24.5 39C20.36 39 17 35.64 17 31.5V21H15Z"
          fill="#7B83EB"
        />
        <rect x="8" y="16" width="18" height="18" rx="3" fill="#4B53BC" />
        <path d="M13 21.2H21V23.4H18.2V30.5H15.8V23.4H13V21.2Z" fill="#FFFFFF" />
      </svg>
    ),
  },
  {
    name: 'Google Meet',
    category: 'Browser & PWA',
    status: 'Verified',
    logo: (
      <svg width="46" height="46" viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <path d="M9 17.5C9 14.46 11.46 12 14.5 12H24V20H9V17.5Z" fill="#00832D" />
        <path d="M9 20H18V28H9V20Z" fill="#0066DA" />
        <path d="M9 28H24V36H14.5C11.46 36 9 33.54 9 30.5V28Z" fill="#EA4335" />
        <path d="M24 12H29.5C31.43 12 33 13.57 33 15.5V32.5C33 34.43 31.43 36 29.5 36H24V12Z" fill="#FFBA00" />
        <path d="M33 20.5L39.6 15.2C40.42 14.54 41.65 15.13 41.65 16.18V31.82C41.65 32.87 40.42 33.46 39.6 32.8L33 27.5V20.5Z" fill="#00AC47" />
        <rect x="17" y="19" width="9" height="10" fill="#FFFFFF" fillOpacity="0.22" />
      </svg>
    ),
  },
  {
    name: 'Webex',
    category: 'Desktop & Web',
    status: 'Verified',
    logo: (
      <svg width="46" height="46" viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="webexGrad" x1="8" y1="16" x2="40" y2="32" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#00BCEB" />
            <stop offset="55%" stopColor="#1E88E5" />
            <stop offset="100%" stopColor="#64C23D" />
          </linearGradient>
        </defs>
        <path
          d="M10.5 18.5C12.2 17.5 14.3 18.1 15.2 19.8L18.8 26.6L21.5 21.1C22.6 18.9 25.6 18.9 26.7 21.1L29.4 26.6L33 19.8C33.9 18.1 36 17.5 37.7 18.5C39.3 19.4 39.9 21.5 39 23.2L33.2 33.7C32 35.8 28.9 35.8 27.8 33.6L24.1 26.4L20.4 33.6C19.3 35.8 16.2 35.8 15 33.7L9.2 23.2C8.3 21.5 8.9 19.4 10.5 18.5Z"
          fill="url(#webexGrad)"
        />
      </svg>
    ),
  },
  {
    name: 'Discord',
    category: 'Desktop & Web',
    status: 'Verified',
    logo: (
      <svg width="46" height="46" viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <rect x="6" y="8" width="36" height="32" rx="10" fill="#5865F2" />
        <path
          d="M31.6 17.8C29.9 17 28.1 16.4 26.2 16.1C26 16.5 25.7 17.1 25.5 17.5C23.5 17.2 21.5 17.2 19.5 17.5C19.3 17.1 19 16.5 18.8 16.1C16.9 16.4 15.1 17 13.4 17.8C10 22.9 9.1 27.9 9.5 32.8C11.7 34.4 13.9 35.4 16 36.1C16.5 35.4 17 34.6 17.4 33.8C16.6 33.5 15.9 33.1 15.2 32.7C15.4 32.5 15.6 32.4 15.8 32.2C20 34.1 24.6 34.1 28.8 32.2C29 32.4 29.2 32.5 29.4 32.7C28.7 33.1 28 33.5 27.2 33.8C27.6 34.6 28.1 35.4 28.6 36.1C30.7 35.4 32.9 34.4 35.1 32.8C35.6 27.1 34.2 22.2 31.6 17.8ZM18.4 29.6C17.1 29.6 16.1 28.4 16.1 27C16.1 25.6 17.1 24.4 18.4 24.4C19.7 24.4 20.7 25.6 20.7 27C20.7 28.4 19.7 29.6 18.4 29.6ZM26.6 29.6C25.3 29.6 24.3 28.4 24.3 27C24.3 25.6 25.3 24.4 26.6 24.4C27.9 24.4 28.9 25.6 28.9 27C28.9 28.4 27.9 29.6 26.6 29.6Z"
          fill="#FFFFFF"
          transform="translate(1.5, -1)"
        />
      </svg>
    ),
  },
  {
    name: 'Slack Huddles',
    category: 'Desktop & Web',
    status: 'Verified',
    logo: (
      <svg width="46" height="46" viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <path d="M16 27.5C16 29.43 14.43 31 12.5 31C10.57 31 9 29.43 9 27.5C9 25.57 10.57 24 12.5 24H16V27.5Z" fill="#E01E5A" />
        <path d="M17.75 27.5C17.75 25.57 19.32 24 21.25 24C23.18 24 24.75 25.57 24.75 27.5V36.5C24.75 38.43 23.18 40 21.25 40C19.32 40 17.75 38.43 17.75 36.5V27.5Z" fill="#E01E5A" />
        <path d="M21.25 16C19.32 16 17.75 14.43 17.75 12.5C17.75 10.57 19.32 9 21.25 9C23.18 9 24.75 10.57 24.75 12.5V16H21.25Z" fill="#36C5F0" />
        <path d="M21.25 17.75C23.18 17.75 24.75 19.32 24.75 21.25C24.75 23.18 23.18 24.75 21.25 24.75H12.5C10.57 24.75 9 23.18 9 21.25C9 19.32 10.57 17.75 12.5 17.75H21.25Z" fill="#36C5F0" />
        <path d="M32 21.25C32 19.32 33.57 17.75 35.5 17.75C37.43 17.75 39 19.32 39 21.25C39 23.18 37.43 24.75 35.5 24.75H32V21.25Z" fill="#2EB67D" />
        <path d="M30.25 21.25C30.25 23.18 28.68 24.75 26.75 24.75C24.82 24.75 23.25 23.18 23.25 21.25V12.5C23.25 10.57 24.82 9 26.75 9C28.68 9 30.25 10.57 30.25 12.5V21.25Z" fill="#2EB67D" />
        <path d="M26.75 32C28.68 32 30.25 33.57 30.25 35.5C30.25 37.43 28.68 39 26.75 39C24.82 39 23.25 37.43 23.25 35.5V32H26.75Z" fill="#ECB22E" />
        <path d="M26.75 30.25C24.82 30.25 23.25 28.68 23.25 26.75C23.25 24.82 24.82 23.25 26.75 23.25H35.5C37.43 23.25 39 24.82 39 26.75C39 28.68 37.43 30.25 35.5 30.25H26.75Z" fill="#ECB22E" />
      </svg>
    ),
  },
  {
    name: 'Lark',
    category: 'Desktop & Web',
    status: 'Verified',
    logo: (
      <svg width="46" height="46" viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <path d="M12 14L27 11L23 23L12 14Z" fill="#00D6B9" />
        <path d="M12 14L23 23L38 19L30 35C23 36 16 32 13 25L12 14Z" fill="#3370FF" />
        <path d="M23 23L38 19L31 28L23 23Z" fill="#1456F0" />
      </svg>
    ),
  },
  {
    name: 'Amazon Chime',
    category: 'Desktop & Web',
    status: 'Verified',
    logo: (
      <svg width="46" height="46" viewBox="0 0 48 48" fill="none" aria-hidden="true">
        {Array.from({ length: 8 }).map((_, idx) => (
          <g key={idx} transform={`rotate(${idx * 45} 24 24)`}>
            <path d="M24 7L29 14L25 18L21 12Z" fill={idx % 2 === 0 ? '#00A8A8' : '#2CC4C4'} />
          </g>
        ))}
        <circle cx="24" cy="24" r="5" fill="#F8F7F4" />
      </svg>
    ),
  },
  {
    name: 'HackerRank',
    category: 'Browser Interviews',
    status: 'Compatible',
    logo: (
      <svg width="46" height="46" viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <polygon points="24,6 40,15 40,33 24,42 8,33 8,15" fill="#0E141E" />
        <path d="M16.5 16H20.5V22H27.5V16H31.5V32H27.5V25.5H20.5V32H16.5V16Z" fill="#FFFFFF" />
        <rect x="27.5" y="16" width="4" height="16" fill="#00EA64" />
      </svg>
    ),
  },
  {
    name: 'CoderPad',
    category: 'Browser Interviews',
    status: 'Compatible',
    logo: (
      <svg width="46" height="46" viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <rect x="7" y="9" width="34" height="30" rx="8" fill="#1F2937" />
        <path d="M15 19L21 24L15 29" stroke="#F97316" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
        <line x1="24" y1="29" x2="33" y2="29" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" />
      </svg>
    ),
  },
];

export function CompatiblePlatforms() {
  return (
    <div style={{ marginBottom: '68px' }}>
      {/* Section Header matching reference style */}
      <div style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '8px',
        marginBottom: '26px',
        textAlign: 'center',
      }}>
        <ShieldCheck size={18} color="#10B981" />
        <span style={{ fontSize: '0.96rem', fontWeight: 700, color: '#111315' }}>
          Works alongside every interview platform
        </span>
        <span style={{ color: '#9CA3AF' }}>·</span>
        <span style={{ fontSize: '0.9rem', color: '#6B7280', fontWeight: 500 }}>
          Zero call hooks or browser plugins required
        </span>
      </div>

      {/* Platform Logo Cards */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
        gap: '14px',
        maxWidth: '940px',
        margin: '0 auto',
      }}>
        {PLATFORMS.map((platform) => (
          <div
            key={platform.name}
            style={{
              background: '#FFFFFF',
              border: '1px solid rgba(17, 19, 21, 0.08)',
              borderRadius: '16px',
              padding: '10px 10px 13px',
              boxShadow: '0 2px 10px rgba(17, 19, 21, 0.03)',
              transition: 'transform 160ms ease, box-shadow 160ms ease',
            }}
          >
            <div style={{
              background: '#F7F5F0',
              borderRadius: '11px',
              height: '88px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
              {platform.logo}
            </div>
            <div style={{ marginTop: '10px', paddingLeft: '4px' }}>
              <div style={{
                fontSize: '0.86rem',
                fontWeight: 700,
                color: '#111315',
                lineHeight: 1.25,
              }}>
                {platform.name}
              </div>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                marginTop: '3px',
                fontSize: '0.73rem',
                color: '#6B7280',
                fontWeight: 500,
              }}>
                <span style={{
                  width: '6px',
                  height: '6px',
                  borderRadius: '50%',
                  background: '#10B981',
                  display: 'inline-block',
                }} />
                <span>{platform.status}</span>
              </div>
            </div>
          </div>
        ))}
      </div>

      <p style={{
        textAlign: 'center',
        marginTop: '20px',
        fontSize: '0.84rem',
        color: '#6B7280',
      }}>
        Runs independently at the Windows 10/11 OS level — compatible with any browser or desktop call, plus CodeSignal, Whereby, and Jitsi.
      </p>
    </div>
  );
}
