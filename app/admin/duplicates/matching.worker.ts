import { clusterDuplicates, type DuplicateCandidate } from '@/lib/duplicate-clusters';

type Request = { hashes: DuplicateCandidate[]; maxD: number; ignores: Set<string>; versions: Map<string,string> };
self.onmessage = (event: MessageEvent<Request>) => {
  const { hashes, maxD, ignores, versions } = event.data;
  self.postMessage(clusterDuplicates(hashes, maxD, ignores, versions));
};
