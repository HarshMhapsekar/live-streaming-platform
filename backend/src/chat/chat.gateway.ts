import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import * as jwt from 'jsonwebtoken';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';

interface ConnectedUser {
  type: 'user' | 'guest';
  sub?: number;
  role?: 'ADMIN' | 'USER';
  guestId?: string;
  name?: string;
}

@WebSocketGateway({
  cors: { origin: '*' },
})
export class ChatGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  constructor(private configService: ConfigService) {}

  // ======================
  // IN-MEMORY STORAGE
  // ======================
  private messages = new Map<number, any[]>();
  private viewers = new Map<number, Set<string>>();
  private mutedUsers = new Map<string, number>(); // streamId:userId → timestamp
  private chatLocked = new Map<number, boolean>();

  // ======================
  // CONNECTION
  // ======================
  handleConnection(client: Socket) {
    try {
      const { token, guestId, guestName } = client.handshake.auth || {};

      if (token) {
        const secret = this.configService.get<string>('JWT_SECRET');

        if (!secret) {
          throw new Error('JWT_SECRET not defined');
        }

        const decoded: any = jwt.verify(token, secret);

        client.data.user = {
          type: 'user',
          name: decoded.name,
          sub: decoded.sub,
          role: decoded.role,
        };
      } else {
        const id = guestId || randomUUID();

        client.data.user = {
          type: 'guest',
          guestId: id,
          name: guestName || `Guest_${id.slice(0, 5)}`,
        };
      }
    } catch {
      client.disconnect();
    }
  }

  // ======================
  // DISCONNECT
  // ======================
  handleDisconnect(client: Socket) {
    const streamId = client.data.streamId;
    if (!streamId) return;

    const user = client.data.user;
    const viewerId =
      user?.type === 'user' ? user.sub : user?.guestId;

    const set = this.viewers.get(streamId);

    if (set && viewerId) {
      set.delete(viewerId.toString());
    }

    this.server.to(`stream-${streamId}`).emit(
      'viewerCount',
      set?.size || 0,
    );
  }

  // ======================
  // JOIN STREAM
  // ======================
  @SubscribeMessage('joinStream')
  joinStream(client: Socket, streamId: number) {
    client.join(`stream-${streamId}`);
    client.data.streamId = streamId;

    const user = client.data.user;
    const viewerId =
      user.type === 'user' ? user.sub : user.guestId;

    if (!this.viewers.has(streamId)) {
      this.viewers.set(streamId, new Set());
    }

    const viewersSet = this.viewers.get(streamId)!;
    viewersSet.add(viewerId.toString());

    this.server.to(`stream-${streamId}`).emit(
      'viewerCount',
      viewersSet.size,
    );

    const history = this.messages.get(streamId) || [];
    client.emit('chatHistory', history.slice(-50));

    if (this.chatLocked.get(streamId)) {
      client.emit('chatLocked');
    }
  }

  // ======================
  // CHAT MESSAGE
  // ======================
  @SubscribeMessage('chatMessage')
  chatMessage(client: Socket, data: any) {
    const user = client.data.user;
    const streamId = data.streamId;

    const viewerId =
      user.type === 'user' ? user.sub : user.guestId;

    const muteKey = `${streamId}:${viewerId}`;
    const muteUntil = this.mutedUsers.get(muteKey);

    if (muteUntil && Date.now() < muteUntil) {
      const seconds = Math.floor((muteUntil - Date.now()) / 1000);
      client.emit('youAreMuted', { secondsLeft: seconds });
      return;
    }

    // 🔥 CHAT LOCK → ONLY ADMIN CAN SEND
    if (this.chatLocked.get(streamId) && user.role !== 'ADMIN') {
      return;
    }

    const msg = {
      id: randomUUID(),
      user: user.name,
      userId: viewerId,
      role: user.type === 'user' ? user.role : 'GUEST',
      message: data.message,
      time: new Date().toISOString(),
      deleted: false,
    };

    if (!this.messages.has(streamId)) {
      this.messages.set(streamId, []);
    }

    const msgs = this.messages.get(streamId)!;
    msgs.push(msg);

    this.server.to(`stream-${streamId}`).emit('chatMessage', msg);
  }

  // ======================
  // DELETE MESSAGE
  // ======================
  @SubscribeMessage('adminDeleteMessage')
  deleteMessage(client: Socket, data: any) {
    const user = client.data.user;

    if (user.type !== 'user' || user.role !== 'ADMIN') return;

    const msgs = this.messages.get(data.streamId) || [];

    msgs.forEach((m) => {
      if (m.id === data.messageId) {
        m.deleted = true;
        m.message = 'This message was deleted';
      }
    });

    this.server.to(`stream-${data.streamId}`).emit(
      'chatMessageUpdated',
      { messageId: data.messageId },
    );
  }

  // ======================
  // MUTE USER
  // ======================
  @SubscribeMessage('adminMuteUser')
  muteUser(client: Socket, data: any) {
    const user = client.data.user;

    if (user.type !== 'user' || user.role !== 'ADMIN') return;

    const key = `${data.streamId}:${data.userId}`;
    const expire = Date.now() + 90000; // 90 sec

    this.mutedUsers.set(key, expire);

    // Notify user instantly
    this.server.to(`stream-${data.streamId}`).emit('userMuted', {
      userId: data.userId,
    });
  }

  // ======================
  // LOCK CHAT
  // ======================
  @SubscribeMessage('adminLockChat')
  lockChat(client: Socket, data: any) {
    const user = client.data.user;

    if (user.type !== 'user' || user.role !== 'ADMIN') return;

    this.chatLocked.set(data.streamId, true);

    this.server.to(`stream-${data.streamId}`).emit('chatLocked');
  }

  // ======================
  // UNLOCK CHAT
  // ======================
  @SubscribeMessage('adminUnlockChat')
  unlockChat(client: Socket, data: any) {
    const user = client.data.user;

    if (user.type !== 'user' || user.role !== 'ADMIN') return;

    this.chatLocked.set(data.streamId, false);

    this.server.to(`stream-${data.streamId}`).emit('chatUnlocked');
  }
}