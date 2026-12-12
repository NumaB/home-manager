import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Doz Manager — gestion de maison privée" },
      {
        name: "description",
        content:
          "Doz Manager aide les membres invités d’un foyer à organiser les réservations et la vie de la maison.",
      },
    ],
  }),
  component: HomePage,
});

function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col px-6 py-10 text-secondary md:px-10 md:py-16">
      <header className="flex items-center gap-3 text-primary">
        <span
          className="grid size-11 shrink-0 place-items-center rounded-[12px_12px_12px_3px] border-2 border-light-primary font-heading text-sm font-extrabold tracking-[-0.08em]"
          aria-hidden="true"
        >
          DM
        </span>
        <span className="font-heading text-xl font-extrabold tracking-[-0.03em]">
          Doz Manager
        </span>
      </header>

      <section className="my-auto max-w-2xl py-16">
        <p className="mb-4 text-sm font-bold uppercase tracking-[0.14em] text-primary">
          Organisation de la maison
        </p>
        <h1 className="mb-6 font-heading text-4xl font-extrabold tracking-[-0.05em] text-primary md:text-6xl">
          La vie de la maison, mieux organisée.
        </h1>
        <p className="mb-8 max-w-xl text-lg leading-8">
          Doz Manager est une application privée qui aide les membres d’un foyer
          à organiser les réservations et à suivre les informations utiles à la
          vie de la maison. L’accès est réservé aux personnes invitées.
        </p>
        <div className="flex flex-wrap gap-4">
          <a
            href="/sign-in"
            className="inline-flex min-h-12 cursor-pointer items-center justify-center rounded-xl bg-primary px-6 py-3 font-semibold text-light-background no-underline hover:opacity-90 focus-visible:outline-3 focus-visible:outline-focus-ring focus-visible:outline-offset-2"
          >
            Se connecter
          </a>
          <Link
            to="/calendar"
            className="inline-flex min-h-12 cursor-pointer items-center justify-center rounded-xl border border-primary px-6 py-3 font-semibold text-primary no-underline hover:bg-focused-background focus-visible:outline-3 focus-visible:outline-focus-ring focus-visible:outline-offset-2"
          >
            Ouvrir le calendrier
          </Link>
        </div>
      </section>

      <footer className="border-t border-burgundy/15 pt-5 text-sm">
        <Link
          to="/confidentialite"
          className="cursor-pointer font-semibold text-primary underline underline-offset-4"
        >
          Politique de confidentialité
        </Link>
      </footer>
    </main>
  );
}
