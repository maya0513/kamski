import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";
import type { Inputs } from "../.kamski/client.ts";
import type { Diet, Era, Specimen } from "../data.ts";
import { apiClient } from "../lib/api.ts";

type SpecimenQuery = Inputs["GET /api/specimens"]["query"];

export interface SpecimenFilterProps {
  specimens: Specimen[];
}

const ERAS: Era[] = ["Triassic", "Jurassic", "Cretaceous"];

export function SpecimenFilter(props: SpecimenFilterProps) {
  const [selectedEras, setSelectedEras] = useState<Era[]>([]);
  const [diet, setDiet] = useState<Diet | "any">("any");
  const [maxLength, setMaxLength] = useState("");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Specimen[]>(props.specimens);
  const [error, setError] = useState("");

  const toggleEra = (era: Era, checked: boolean): void => {
    setSelectedEras((current) =>
      checked ? [...current, era] : current.filter((entry) => entry !== era),
    );
  };

  const apply = async (event: Event): Promise<void> => {
    event.preventDefault();
    try {
      const query: SpecimenQuery = {};
      if (diet !== "any") {
        query.diet = diet;
      }
      if (selectedEras.length > 0) {
        query.era = selectedEras;
      }
      if (maxLength !== "") {
        query.maxLength = maxLength;
      }
      if (q !== "") {
        query.q = q;
      }
      const output = await apiClient().request("GET /api/specimens", { query });
      setResults(output.items);
      setError("");
    } catch {
      setError("The catalog search failed. Please try again.");
    }
  };

  return (
    <section>
      <form onSubmit={(event) => void apply(event)}>
        <fieldset>
          <legend>Era</legend>
          {ERAS.map((era) => (
            <label key={era}>
              <input
                type="checkbox"
                checked={selectedEras.includes(era)}
                onChange={(event) => toggleEra(era, (event.target as HTMLInputElement).checked)}
              />{" "}
              {era}
            </label>
          ))}
        </fieldset>
        <p>
          <label>
            Diet{" "}
            <select
              value={diet}
              onChange={(event) =>
                setDiet((event.target as HTMLSelectElement).value as Diet | "any")
              }
            >
              <option value="any">any</option>
              <option value="herbivore">herbivore</option>
              <option value="carnivore">carnivore</option>
              <option value="omnivore">omnivore</option>
            </select>
          </label>
        </p>
        <p>
          <label>
            Max length (m){" "}
            <input
              type="number"
              min="0"
              step="0.5"
              value={maxLength}
              onInput={(event) => setMaxLength((event.target as HTMLInputElement).value)}
            />
          </label>
        </p>
        <p>
          <label>
            Name search{" "}
            <input
              type="text"
              value={q}
              onInput={(event) => setQ((event.target as HTMLInputElement).value)}
            />
          </label>
        </p>
        <button type="submit">Apply filters</button>
      </form>
      {error !== "" ? <p role="alert">{error}</p> : null}
      <p>
        {results.length} specimen{results.length === 1 ? "" : "s"} shown
      </p>
      <ul>
        {results.map((specimen) => (
          <li key={specimen.slug}>
            <a href={`/specimens/${specimen.slug}`}>{specimen.name}</a> — {specimen.era},{" "}
            {specimen.diet}, {specimen.lengthM} m
          </li>
        ))}
      </ul>
    </section>
  );
}

export default defineIsland(SpecimenFilter, { trigger: "load" });
