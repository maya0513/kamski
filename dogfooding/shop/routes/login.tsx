import LoginForm from "../islands/LoginForm.tsx";

export default function LoginPage() {
  return (
    <main>
      <h1>Sign in</h1>
      <p>
        Demo accounts (development defaults):
        mina@corner-shop.example (password "awning", administrator) and
        ren@corner-shop.example (password "basket", member).
      </p>
      <LoginForm />
    </main>
  );
}
