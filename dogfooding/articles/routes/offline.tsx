import { definePage } from "@kamski-js/frontend";

export const page = definePage({ render: "static", sitemap: false, title: "Offline — Field Notes" });

export default function OfflinePage() {
  return (
    <main>
      <h1>You are offline</h1>
      <p>Field Notes keeps the pages you have already read on this device. Reconnect to read the rest.</p>
    </main>
  );
}
