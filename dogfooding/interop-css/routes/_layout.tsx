import type { LayoutProps } from "@kamski-js/frontend";
import "../styles/global.css";

export default function SiteLayout(props: LayoutProps) {
  return (
    <>
      <link rel="stylesheet" href="/panda.css" />
      <div class="gallery-shell">
        <header>
          <p>Style Gallery</p>
          <nav class="gallery-nav">
            <a href="/">CSS Modules</a>
            <a href="/vanilla">vanilla-extract</a>
            <a href="/panda">Panda CSS</a>
            <a href="/stylex">StyleX</a>
          </nav>
        </header>
        {props.children}
      </div>
    </>
  );
}
