import { useId, type SVGProps } from "react";

const KODIBRI_ICON_PATH =
  "M2 6L8.2 8.6M11.8 8.6C14 5 17.5 3.5 21.5 3M8.6 11C9 15.5 13 19.5 20 21M11.6 10.6C14 13 16.5 16.5 20 21M8 9.5a2 2 0 1 0 4 0a2 2 0 1 0-4 0";

/** The hummingbird line icon, drawn in the current text color. */
export function KodibriIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d={KODIBRI_ICON_PATH} />
    </svg>
  );
}

/** The app icon: a dark hummingbird with a red throat on a mint tile. */
export function KodibriAppIcon(props: SVGProps<SVGSVGElement>) {
  const gradientId = useId();
  return (
    <svg {...props} viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8BE3CA" />
          <stop offset="1" stopColor="#4FB896" />
        </linearGradient>
      </defs>
      <rect width="100" height="100" rx="22" fill={`url(#${CSS.escape(gradientId)})`} />
      <g transform="translate(12 8) scale(0.78)">
        <path d="M56 46C62 28 76 15 95 10C92 30 81 46 61 58Z" fill="#3B2A22" />
        <path
          d="M45 42C43 57 49 69 59 77L62 97L69 86L78 95L72 73C77 60 73 46 63 40C57 36 49 37 45 42Z"
          fill="#2A1D17"
        />
        <circle cx="53" cy="35" r="11" fill="#2A1D17" />
        <path d="M45 30L8 17L46 39Z" fill="#2A1D17" />
        <path d="M44 41C46 48 53 51 59 48C56 43 51 40 46 38Z" fill="#D23A44" />
      </g>
    </svg>
  );
}
