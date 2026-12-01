import type { StudyAPI } from '../../electron/preload';

declare global {
  interface Window {
    studyAPI?: StudyAPI;
  }
}

export {};
