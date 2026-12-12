import LoginForm from "../islands/LoginForm.tsx";

export default function LoginPage() {
  return (
    <main>
      <h1>Sign in</h1>
      <p>
        Demo accounts (development defaults): librarian@library.example (password "quiet-stacks",
        librarian), mina@library.example and theo@library.example (password "reading-card",
        members).
      </p>
      <LoginForm />
    </main>
  );
}
