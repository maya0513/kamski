import BatchForm from "../islands/BatchForm.tsx";
import PostForm from "../islands/PostForm.tsx";

export default function SubmitPage() {
  return (
    <main>
      <h1>Submit a photo</h1>
      <p>
        Hand a frame to the desk. You need to be signed in; photos must be PNG or JPEG and at most
        900 KB. Caption and edition size are optional. The desk reads the image header, records the
        dimensions, and prepares a thumbnail card for every accepted photo.
      </p>
      <PostForm />
      <BatchForm />
    </main>
  );
}
