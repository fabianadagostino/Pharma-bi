import { Link } from "wouter";

export default function NotFound() {
  return (
    <div className="flex flex-col items-center justify-center h-64">
      <h1 className="text-4xl font-bold mb-2">404</h1>
      <p className="text-muted-foreground mb-4">Página não encontrada</p>
      <Link href="/dashboard" className="text-primary hover:underline">
        Voltar ao dashboard
      </Link>
    </div>
  );
}
