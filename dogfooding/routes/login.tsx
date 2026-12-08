import LoginForm from "../islands/LoginForm.tsx";

export default function LoginPage() {
  return (
    <main>
      <h1>Sign in</h1>
      <p>
        Demo accounts: ada@saurus.example (password "amber", administrator) and kenji@saurus.example
        (password "fern", member).
      </p>
      <LoginForm />
    </main>
  );
}
