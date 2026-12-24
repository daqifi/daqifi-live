/** The simulated board's worker, as script text. build.mjs puts it in. */
declare const BOARD_WORKER_SOURCE: string;
declare module '*.css';
interface Window {
  showSaveFilePicker?(options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }): Promise<FileSystemFileHandle>;
}
