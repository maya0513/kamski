import AppraisalForm from "../islands/AppraisalForm.tsx";

export default function AppraisalPage() {
  return (
    <main>
      <h1>Fossil appraisal</h1>
      <p>
        Found a fossil? Send us a photo and our preparators will tell you whether it is a dinosaur,
        a rock that looks like a dinosaur, or (once) a garden ornament. Photos must be PNG or JPEG
        and at most 200 KB.
      </p>
      <AppraisalForm />
    </main>
  );
}
