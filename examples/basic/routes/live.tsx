export const prerender = false;

export default function Live(props: { request: Request }) {
  const url = new URL(props.request.url);
  return (
    <main>
      <h1>live page</h1>
      <p>
        このページは prerender = false なので、ビルドでは出力されず、kamski start
        がリクエストごとに描く。受け取ったパスは {url.pathname}、メソッドは{" "}
        {props.request.method}、描画時刻は {new Date().toISOString()}。
      </p>
    </main>
  );
}
