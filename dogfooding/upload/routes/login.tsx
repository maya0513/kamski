import LoginForm from "../islands/LoginForm.tsx";

export default function LoginPage() {
  return (
    <main>
      <h1>Sign in</h1>
      <p>
        Demo accounts (development defaults):
        editor@photodesk.example (password "darkroom", editor) and
        contributor@photodesk.example (password "aperture", member).
      </p>
      <LoginForm />
    </main>
  );
}
