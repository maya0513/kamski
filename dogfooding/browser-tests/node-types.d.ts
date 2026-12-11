declare const process: {
  env: Record<string, string | undefined>;
};

declare module "node:http" {
  interface AttackerResponse {
    writeHead(status: number, headers: Record<string, string>): void;
    end(body: string): void;
  }

  export function createServer(
    handler: (request: unknown, response: AttackerResponse) => void,
  ): {
    listen(port: number, host: string): void;
  };
}
