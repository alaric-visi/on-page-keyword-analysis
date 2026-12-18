export interface KeywordBackgroundApi {
  readonly size: number;
  readonly floor: number;
  readonly zipf: (word: string) => number;
}

export type KeywordCoreApi = Record<string, any>;

declare global {
  interface Window {
    KeywordCore?: KeywordCoreApi;
    KeywordBackground?: KeywordBackgroundApi;
  }
  var KeywordCore: KeywordCoreApi | undefined;
  var KeywordBackground: KeywordBackgroundApi | undefined;
}
