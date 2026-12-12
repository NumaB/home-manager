import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/confidentialite")({
  head: () => ({
    meta: [
      { title: "Politique de confidentialité — Doz Manager" },
      {
        name: "description",
        content:
          "Informations sur les données utilisées par Doz Manager, notamment lors de la connexion avec Google.",
      },
    ],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-6 py-10 text-secondary md:px-10 md:py-16">
      <header className="mb-10 flex items-center justify-between gap-4">
        <Link
          to="/"
          className="cursor-pointer font-heading text-lg font-extrabold text-primary no-underline"
        >
          Doz Manager
        </Link>
        <a
          href="/sign-in"
          className="cursor-pointer font-semibold text-primary underline underline-offset-4"
        >
          Se connecter
        </a>
      </header>

      <article className="space-y-7 leading-7">
        <div>
          <h1 className="mb-3 font-heading text-3xl font-extrabold tracking-[-0.04em] text-primary md:text-4xl">
            Politique de confidentialité
          </h1>
          <p>
            Doz Manager est une application privée d’organisation de la maison,
            accessible uniquement sur invitation. Cette page décrit les données
            utilisées pour la connexion et le fonctionnement de l’application.
          </p>
        </div>

        <section>
          <h2 className="mb-2 font-heading text-xl font-bold text-primary">
            Données Google et leur utilisation
          </h2>
          <p>
            Si vous choisissez « Continuer avec Google », Clerk, notre service
            d’authentification, reçoit les informations de base nécessaires à
            l’identification de votre compte, notamment un identifiant Google,
            votre adresse e-mail et, lorsqu’il est fourni, votre nom. Doz
            Manager utilise ces données uniquement pour authentifier les membres
            invités, associer leur compte à leur profil de membre et afficher
            leur nom dans l’application. Doz Manager ne demande pas l’accès à
            Gmail, Google Drive ou aux contacts, et n’utilise pas les données
            Google pour la publicité ni pour les vendre.
          </p>
        </section>

        <section>
          <h2 className="mb-2 font-heading text-xl font-bold text-primary">
            Données de l’application et partage
          </h2>
          <p>
            Clerk conserve les données nécessaires à l’authentification. Doz
            Manager conserve l’identifiant Clerk du membre, son nom d’affichage
            et les informations saisies dans l’application, par exemple les
            dates, titres et descriptions des réservations ainsi que les votes
            associés. Le nom d’affichage peut être initialisé à partir du nom
            fourni par Clerk et peut ensuite être modifié dans l’application.
          </p>
          <p className="mt-3">
            Les informations nécessaires à l’organisation du foyer sont visibles
            par les membres autorisés de ce foyer selon les fonctions de
            l’application. L’identité Google est traitée par Clerk pour fournir
            l’authentification. Les données applicatives de production sont
            prévues sur une base PostgreSQL hébergée chez Scaleway, à Paris.
          </p>
        </section>

        <section>
          <h2 className="mb-2 font-heading text-xl font-bold text-primary">
            Conservation et demandes
          </h2>
          <p>
            Les données de compte sont conservées dans Clerk tant que le compte
            existe. La désactivation d’un membre bloque son accès, mais ne
            supprime pas automatiquement l’historique des réservations et des
            votes. Pour toute question ou demande concernant vos données,
            contactez l’administrateur du foyer qui vous a invité.
          </p>
        </section>

        <section>
          <h2 className="mb-2 font-heading text-xl font-bold text-primary">
            Cookies et services tiers
          </h2>
          <p>
            Des cookies nécessaires à la connexion et au maintien de la session
            sont utilisés par Clerk. L’interface charge également les polices DM
            Sans et Manrope depuis Google Fonts ; le navigateur contacte ce
            service pour les récupérer.
          </p>
        </section>

        <p className="border-t border-burgundy/15 pt-5 text-sm">
          Pour revenir à l’accueil, consultez la{" "}
          <Link
            to="/"
            className="cursor-pointer font-semibold text-primary underline underline-offset-4"
          >
            page Doz Manager
          </Link>
          .
        </p>
      </article>
    </main>
  );
}
