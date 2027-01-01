import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { EmptyState } from '../components/ui';

export default function NotFound() {
  return (
    <div className="card">
      <EmptyState
        icon={Compass}
        title="Page introuvable"
        description="Cette adresse ne correspond à aucune page de l’application. Revenez au tableau de bord pour continuer."
        action={
          <Link to="/" className="btn-primary">
            Retour au tableau de bord
          </Link>
        }
      />
    </div>
  );
}
