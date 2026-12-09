import { endpoint, sse, v } from "@kamski-js/backend";

const FINDS = [
  "a tyrannosaurus tooth",
  "a triceratops frill fragment",
  "an ammonite the size of a dinner plate",
  "a velociraptor claw",
  "a section of sauropod vertebra",
  "a coprolite (the crew is thrilled)",
];

const discovery = v.object({ find: v.string(), sector: v.string(), when: v.string() });

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export default endpoint(
  {
    auth: "public",
    method: "GET",
    output: sse({ discovery }),
    path: "/api/dig/events",
  },
  async function* () {
    let index = 0;
    for (;;) {
      const find = FINDS[index % FINDS.length] as string;
      yield {
        data: { find, sector: "Sector 7", when: new Date().toISOString() },
        event: "discovery",
      };
      index += 1;
      await sleep(1500);
    }
  },
);
