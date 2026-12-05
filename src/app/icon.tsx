import { ImageResponse } from "next/og";

// Sendly favicon — teal rounded square with a white "S" lettermark.
// Next.js renders this at build time and auto-injects <link rel="icon">
// into <head>.

export const runtime = "edge";
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          // Sendly teal — matches the primary CSS variable in globals.css
          background: "#0ea5e9",
          borderRadius: 7,
        }}
      >
        {/* Bold "S" lettermark */}
        <span
          style={{
            color: "#ffffff",
            fontSize: 20,
            fontWeight: 800,
            fontFamily: "sans-serif",
            lineHeight: 1,
            letterSpacing: "-0.5px",
          }}
        >
          S
        </span>
      </div>
    ),
    { ...size },
  );
}
