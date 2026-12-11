import { useMemo } from "react";
import { encode } from "uqr";

type QrCodeProps = {
  value: string;
  size?: number;
  label?: string;
};

/**
 * Renders a crisp monochrome SVG QR code on a white quiet-zone plate so mobile
 * cameras scan reliably in both dark and light dashboard themes.
 */
export function QrCode({ value, size = 152, label = "QR code" }: QrCodeProps) {
  const { viewBox, path } = useMemo(() => {
    const { data, size: modules } = encode(value, { ecc: "M", border: 2 });
    const parts: string[] = [];
    for (let y = 0; y < modules; y++) {
      const row = data[y];
      if (!row) continue;
      for (let x = 0; x < modules; x++) {
        if (row[x]) parts.push(`M${x},${y}h1v1h-1z`);
      }
    }
    return {
      viewBox: `0 0 ${modules} ${modules}`,
      path: parts.join(""),
    };
  }, [value]);

  return (
    <div className="inline-flex rounded-lg border border-border/60 bg-white p-2 shadow-xs">
      <svg
        width={size}
        height={size}
        viewBox={viewBox}
        role="img"
        aria-label={label}
        shapeRendering="crispEdges"
      >
        <rect width="100%" height="100%" fill="#ffffff" />
        <path d={path} fill="#141413" />
      </svg>
    </div>
  );
}
