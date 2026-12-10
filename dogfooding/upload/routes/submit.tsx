import PostForm from "../islands/PostForm.tsx";

export default function SubmitPage() {
  return (
    <main>
      <h1>Submit a photo</h1>
      <p>
        Hand a frame to the desk. You need to be signed in; photos must be PNG or JPEG and at most
        200 KB. Caption and edition size are optional.
      </p>
      <PostForm />
    </main>
  );
}
