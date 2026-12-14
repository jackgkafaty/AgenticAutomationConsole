import { Callout } from '../ui/Feedback';
import { lacksPropertyScope, PROPERTY_WRITE_SCOPE } from '../../lib/customProperties';
import { useSession } from '../../state/session';

/** Says up front when this sign-in can't change custom properties, rather than after GitHub refuses a change. */
export function PropertyAccessNotice() {
  const { session } = useSession();
  if (!lacksPropertyScope(session.oauthScopes)) return null;
  const scopes = session.oauthScopes?.length ? session.oauthScopes.join(', ') : 'no scopes';
  return (
    <Callout tone="warning" title={`This sign-in can’t change custom properties`}>
      GitHub requires the <code>{PROPERTY_WRITE_SCOPE}</code> scope to create properties or set their values, and this token
      has {scopes}. This console is meant for organization owners: sign out, then use Login with GitHub, which asks for{' '}
      <code>{PROPERTY_WRITE_SCOPE}</code>, or a token with it.
    </Callout>
  );
}
