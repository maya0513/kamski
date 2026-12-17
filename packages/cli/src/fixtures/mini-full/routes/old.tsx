import { definePage, redirect } from "@kamski-js/frontend";

export const page = definePage({
render: "static",
load() {
  return redirect("/");
},
});

export default function Old() {
  return <p>old page</p>;
}
