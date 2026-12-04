import type { LayoutProps } from "@kamski-js/frontend";

export default function DocsLayout(props: LayoutProps) {
  return (
    <>
      <header>
        <nav>
          <a href="/">kamski 設計メモ</a>{" "}
          <a href="https://github.com/maya0513/kamski">GitHub</a>
        </nav>
      </header>
      {props.children}
      <footer>
        <p>このサイトは kamski 自身でビルドされています（docs/design.md が正本）。</p>
      </footer>
    </>
  );
}
