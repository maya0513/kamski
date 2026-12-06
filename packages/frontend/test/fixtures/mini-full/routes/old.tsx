import { redirect } from "@kamski-js/frontend";

export function load() {
  return redirect("/");
}

export default function Old() {
  return <p>old page</p>;
}
