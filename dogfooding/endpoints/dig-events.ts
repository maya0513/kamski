import { endpoint, raw, sseResponse } from "@kamski-js/backend";

const FINDS = [
  "a tyrannosaurus tooth",
  "a triceratops frill fragment",
  "an ammonite the size of a dinner plate",
  "a velociraptor claw",
  "a section of sauropod vertebra",
  "a coprolite (the crew is thrilled)",
];

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function* discoveries(): AsyncGenerator<{ data: string; event: string }> {
  let index = 0;
  for (;;) {
    const find = FINDS[index % FINDS.length] as string;
    yield {
      data: JSON.stringify({ find, sector: "Sector 7", when: new Date().toISOString() }),
      event: "discovery",
    };
    index += 1;
    await sleep(1500);
  }
}

export default endpoint(
  {
    auth: "public",
    method: "GET",
    output: raw("text/event-stream"),
    path: "/api/dig/events",
  },
  () => sseResponse(discoveries()),
);
