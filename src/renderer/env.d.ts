import type {MarkitApi} from '../preload';

declare global {
  interface Window {
    // preload で公開されたAPI
    markit: MarkitApi;
  }
}
