import type { LayoutProps } from "@kamski-js/frontend";

export default function SiteLayout(props: LayoutProps) {
  return (
    <>
      <link rel="stylesheet" href="/style.css" />
      <div class="min-h-screen bg-paper text-stone-900">
        <header class="border-b border-stone-300 px-6 py-4">
          <p class="text-lg font-semibold tracking-tight">Reading List</p>
        </header>
        {props.children}
        <footer class="px-6 py-4 text-sm text-stone-600">
          Reading List — a fictional shelf, styled with Tailwind CSS.
        </footer>
      </div>
    </>
  );
}
