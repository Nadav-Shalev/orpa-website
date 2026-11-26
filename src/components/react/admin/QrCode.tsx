import { useMemo } from 'react';
import { encode } from 'uqr';

interface Props {
  value: string;
  label: string;
}

/**
 * QR code rendered locally as SVG (the value — a TOTP provisioning URI containing the secret —
 * never leaves the browser to a QR service). Dark modules on white; SVG coordinates do not
 * mirror in right-to-left pages.
 */
export default function QrCode({ value, label }: Props) {
  const { path, size } = useMemo(() => {
    const qr = encode(value, { ecc: 'M', border: 2 });
    let d = '';
    qr.data.forEach((row, y) =>
      row.forEach((dark, x) => {
        if (dark) d += `M${x} ${y}h1v1h-1z`;
      }),
    );
    return { path: d, size: qr.size };
  }, [value]);

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="size-56 max-w-full bg-white"
    >
      <rect width={size} height={size} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}
