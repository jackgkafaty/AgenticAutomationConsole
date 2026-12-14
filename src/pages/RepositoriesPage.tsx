import { RepoPicker } from '../components/repos/RepoPicker';
import { PageHeader } from '../components/ui/Layout';
import { useSession } from '../state/session';

/** Every repository the token can see in the organization, whether each can hold agent automations, and its custom properties. */
export function RepositoriesPage() {
  const { session } = useSession();
  return (
    <>
      <PageHeader
        title="Repositories"
        description={`Repositories in ${session.org.login} that this token can see, and whether each can hold agent automations.`}
      />
      <RepoPicker mode="view" />
    </>
  );
}
