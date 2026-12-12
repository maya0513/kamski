import LoginForm from "../islands/LoginForm.tsx";

export default function LoginPage() {
  return (
    <main>
      <h1>Sign in</h1>
      <p>
        Demo accounts (development defaults):
        admin@console.example (password "harbor-light", administrator) and
        member@console.example (password "paper-plane", member).
      </p>
      <LoginForm />
    </main>
  );
}
