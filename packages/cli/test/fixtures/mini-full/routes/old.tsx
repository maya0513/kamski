import { definePage, redirect } from "@kamski-js/frontend";

export const page = definePage({
mode: "ssg",
load() {
  return redirect("/");
},
});

export default function Old() {
  return <p>old page</p>;
}
