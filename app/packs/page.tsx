import { PacksExplorer } from '@/components/packs/PacksExplorer';
import { listSimsPacks } from '@/services/pack-sync.service';

export const dynamic = 'force-dynamic';

export default async function PacksPage() {
  const catalog = await listSimsPacks({ sort: 'releaseDate', direction: 'desc' });

  return <PacksExplorer initialPacks={catalog.packs} initialAvailableTypes={catalog.availableTypes} />;
}
