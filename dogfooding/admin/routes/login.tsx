import LoginForm from "../islands/LoginForm.tsx";

export default function LoginPage() {
  return (
    <main>
      <h1>Sign in</h1>
      <p>
        Demo accounts (development defaults): admin@console.example (password "harbor-light",
        administrator), member@console.example (password "paper-plane", member), and
        viewer@console.example (password "window-seat", viewer).
      </p>
      <LoginForm />
    </main>
  );
}
