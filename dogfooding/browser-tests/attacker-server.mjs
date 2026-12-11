import { createServer } from "node:http";

const page = `<!doctype html>
<html lang="en">
  <head><title>Cross-origin form</title></head>
  <body>
    <h1>Cross-origin form</h1>
    <form
      action="http://127.0.0.1:8916/api/admin/cache/invalidate"
      method="post"
      enctype="text/plain"
    >
      <input name='{"tag":"console-status","x":"' value='"}' />
      <button type="submit">Submit cross-origin form</button>
    </form>
  </body>
</html>`;

createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end(page);
}).listen(8921, "127.0.0.1");
