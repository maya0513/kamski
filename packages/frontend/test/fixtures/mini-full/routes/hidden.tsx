import { definePage, notFound } from "@kamski-js/frontend";

export const page = definePage({
mode: "ssg",
load() {
  return notFound();
},
});

export default function Hidden() {
  return <p>hidden page</p>;
}
