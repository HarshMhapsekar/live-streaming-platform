import {
  Injectable,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Stream } from './streams.entity';
import { randomUUID } from 'crypto';
import { StreamViewerService } from './streams.viewer.service';

@Injectable()
export class StreamsService {
  constructor(
    @InjectRepository(Stream)
    private streamRepo: Repository<Stream>,

    private readonly viewerService: StreamViewerService,
  ) {}

  // 🔥 IN-MEMORY CHAT LOCK
  private chatLocked = new Map<number, boolean>();

  // ======================
  // CREATE STREAM
  // ======================
  async createStream(hostId: number, title: string) {
    const stream = this.streamRepo.create({
      host_id: hostId,
      title,
      stream_key: randomUUID(),
      status: 'CREATED',
    });

    return this.streamRepo.save(stream);
  }

  // ======================
  // LIST ADMIN STREAMS
  // ======================
  async getStreamsByHost(hostId: number) {
    return this.streamRepo.find({
      where: { host_id: hostId },
      order: { created_at: 'DESC' },
    });
  }

  // ======================
  // START STREAM
  // ======================
  async startStream(streamId: number, user: any) {
    const stream = await this.streamRepo.findOne({
      where: { id: streamId },
    });

    if (!stream) throw new NotFoundException();

    if (stream.host_id !== user.sub) {
      throw new ForbiddenException();
    }

    return this.streamRepo.update(streamId, {
      status: 'LIVE',
    });
  }

  // ======================
  // END STREAM
  // ======================
  async endStream(streamId: number, user: any) {
    const stream = await this.streamRepo.findOne({
      where: { id: streamId },
    });

    if (!stream) throw new NotFoundException();

    if (stream.host_id !== user.sub) {
      throw new ForbiddenException();
    }

    // DB update
    await this.streamRepo.update(streamId, {
      status: 'ENDED',
      ended_at: new Date(),
    });

    // 🔥 LOCK CHAT (IN-MEMORY)
    this.chatLocked.set(streamId, true);

    // 🔥 RESET VIEWERS
    await this.viewerService.resetViewers(streamId);

    return { message: 'Stream ended' };
  }

  // ======================
  // GET LIVE STREAMS
  // ======================
  async getLiveStreams() {
    return this.streamRepo.find({
      where: { status: 'LIVE' },
      select: ['id', 'title', 'status', 'created_at'],
      order: { created_at: 'DESC' },
    });
  }

  // ======================
  // GET STREAM
  // ======================
  async getStream(id: number) {
    return this.streamRepo.findOne({ where: { id } });
  }

  // ======================
  // CHECK CHAT LOCK (optional use)
  // ======================
  isChatLocked(streamId: number): boolean {
    return this.chatLocked.get(streamId) || false;
  }
}