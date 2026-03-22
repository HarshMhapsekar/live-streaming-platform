import { Injectable } from '@nestjs/common';

@Injectable()
export class StreamViewerService {
  
  // 🔥 In-memory viewer tracking
  private viewers = new Map<number, Set<string>>();

  // ======================
  // ADD VIEWER
  // ======================
  addViewer(streamId: number, userId: string) {
    if (!this.viewers.has(streamId)) {
      this.viewers.set(streamId, new Set());
    }

    this.viewers.get(streamId)!.add(userId);
  }

  // ======================
  // REMOVE VIEWER
  // ======================
  removeViewer(streamId: number, userId: string) {
    const set = this.viewers.get(streamId);
    if (set) {
      set.delete(userId);
    }
  }

  // ======================
  // COUNT VIEWERS
  // ======================
  getViewerCount(streamId: number): number {
    return this.viewers.get(streamId)?.size || 0;
  }

  // ======================
  // RESET VIEWERS (END STREAM)
  // ======================
  resetViewers(streamId: number) {
    this.viewers.delete(streamId);
  }
}