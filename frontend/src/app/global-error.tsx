"use client";

/** Last resort, when even the menu cannot be drawn. Plain styles: the app's own may not have loaded. */
export default function GlobalError({ error }: { error: Error }) {
  return (
    <html lang="en-IN">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", background: "#0b2427", color: "#f0f7f5", fontFamily: "system-ui, sans-serif" }}>
        <div role="alert" style={{ maxWidth: 460, padding: 24, lineHeight: 1.5 }}>
          <h1 style={{ fontSize: 24 }}>Kosh could not open</h1>
          <p>Your data is safe. If you have just updated Kosh, restart your laptop, wait two minutes, then try again.</p>
          <button type="button" onClick={() => window.location.reload()} style={{ minHeight: 44, padding: "0 20px", border: 0, borderRadius: 12, background: "#2fd3a0", color: "#03231a", font: "inherit", fontWeight: 650, cursor: "pointer" }}>Try again</button>
          <p style={{ fontSize: 13, color: "#c0d2cd" }}>For support: {error.message} (Kosh {process.env.NEXT_PUBLIC_APP_VERSION})</p>
        </div>
      </body>
    </html>
  );
}
