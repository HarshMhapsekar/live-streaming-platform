import { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import api from "../api/axios";
import Hls from "hls.js";
import { io } from "socket.io-client";
import { jwtDecode } from "jwt-decode";

const SOCKET_URL = "http://192.168.0.104:3000";
const HLS_BASE = "http://192.168.0.104:8080/live";

export default function Watch() {
  const { id } = useParams();
  const navigate = useNavigate();

  const videoRef = useRef(null);
  const chatRef = useRef(null);
  const socketRef = useRef(null);
  const hlsRef = useRef(null);
  const muteTimerRef = useRef(null);

  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [viewerCount, setViewerCount] = useState(0);
  const [copied, setCopied] = useState(false);
  const [muted, setMuted] = useState(false);
  const [muteSeconds, setMuteSeconds] = useState(0);
  const [chatLocked, setChatLocked] = useState(false);

  const token = localStorage.getItem("token");
  const guestId = localStorage.getItem("guestId");
  const guestName = localStorage.getItem("guestName");

  const user = token ? jwtDecode(token) : null;
  const isAdmin = user?.role === "ADMIN";

  useEffect(() => {
    if (!token && !guestId) navigate("/login");
  }, []);

  useEffect(() => {
    loadStream();
    initSocket();

    return () => {
      socketRef.current?.disconnect();
      hlsRef.current?.destroy();
      clearInterval(muteTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (chatRef.current) {
      chatRef.current.scrollTop = chatRef.current.scrollHeight;
    }
  }, [messages]);

  // ======================
  // LOAD STREAM (FIXED)
  // ======================
  async function loadStream() {
    try {
      const res = await api.get(`/stream/${id}`);

      console.log("STREAM:", res.data);

      const url = `${HLS_BASE}/${res.data.stream_key}.m3u8`;

      console.log("HLS URL:", url);

      if (Hls.isSupported()) {
        const hls = new Hls({
          lowLatencyMode: true,
          liveSyncDurationCount: 2,
          maxBufferLength: 10,
        });

        hlsRef.current = hls;

        hls.loadSource(url);
        hls.attachMedia(videoRef.current);

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          console.log("HLS READY");

          videoRef.current.play().catch(() => {});
        });

        hls.on(Hls.Events.ERROR, (event, data) => {
          console.error("HLS ERROR:", data);

          if (data.fatal) {
            switch (data.type) {
              case Hls.ErrorTypes.NETWORK_ERROR:
                hls.startLoad();
                break;

              case Hls.ErrorTypes.MEDIA_ERROR:
                hls.recoverMediaError();
                break;

              default:
                hls.destroy();
                break;
            }
          }
        });

      } else if (videoRef.current.canPlayType("application/vnd.apple.mpegurl")) {
        videoRef.current.src = url;
        videoRef.current.addEventListener("loadedmetadata", () => {
          videoRef.current.play();
        });
      }
    } catch (e) {
      console.error("STREAM LOAD ERROR:", e);
    }
  }

  // ======================
  // SOCKET
  // ======================
  function initSocket() {
    socketRef.current = io(SOCKET_URL, {
      auth: { token, guestId, guestName },
    });

    socketRef.current.on("connect", () => {
      socketRef.current.emit("joinStream", Number(id));
    });

    socketRef.current.on("chatHistory", setMessages);

    socketRef.current.on("chatMessage", (m) =>
      setMessages((prev) => [...prev, m])
    );

    socketRef.current.on("chatMessageUpdated", ({ messageId }) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, deleted: true, message: "This message was deleted" }
            : m
        )
      );
    });

    socketRef.current.on("viewerCount", setViewerCount);

    socketRef.current.on("chatLocked", () => setChatLocked(true));
    socketRef.current.on("chatUnlocked", () => setChatLocked(false));

    socketRef.current.on("youAreMuted", ({ secondsLeft }) => {
      setMuted(true);
      setMuteSeconds(secondsLeft);

      clearInterval(muteTimerRef.current);

      muteTimerRef.current = setInterval(() => {
        setMuteSeconds((s) => {
          if (s <= 1) {
            clearInterval(muteTimerRef.current);
            setMuted(false);
            return 0;
          }
          return s - 1;
        });
      }, 1000);
    });
  }

  // ======================
  // SEND MESSAGE
  // ======================
  function send() {
    if (muted || (!isAdmin && chatLocked) || !input.trim()) return;

    socketRef.current.emit("chatMessage", {
      streamId: Number(id),
      message: input,
    });

    setInput("");
  }

  function deleteMsg(messageId) {
    socketRef.current.emit("adminDeleteMessage", {
      streamId: Number(id),
      messageId,
    });
  }

  function muteUser(userId) {
    socketRef.current.emit("adminMuteUser", {
      streamId: Number(id),
      userId,
    });
  }

  function lockChat() {
    socketRef.current.emit("adminLockChat", {
      streamId: Number(id),
    });
  }

  function unlockChat() {
    socketRef.current.emit("adminUnlockChat", {
      streamId: Number(id),
    });
  }

  function logout() {
    localStorage.clear();
    navigate("/login");
  }

  function share() {
    const url = window.location.href;
    navigator.clipboard.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <>
      <div className="h-screen bg-black text-white flex flex-col md:flex-row">

        {/* VIDEO */}
        <div className="flex-1 flex flex-col">

          <div className="flex justify-between items-center px-4 py-3 border-b border-neutral-800">
            <div className="text-sm">
              👤 {token ? user?.name : guestName}
            </div>

            <div className="flex gap-2">
              {isAdmin && (
                <>
                  <button onClick={lockChat} className="bg-yellow-600 px-3 py-1 rounded text-xs">
                    Lock
                  </button>
                  <button onClick={unlockChat} className="bg-green-600 px-3 py-1 rounded text-xs">
                    Unlock
                  </button>
                </>
              )}

              <button onClick={share} className="bg-blue-600 px-3 py-1 rounded text-xs">
                Share
              </button>

              <button onClick={logout} className="bg-red-600 px-3 py-1 rounded text-xs">
                Logout
              </button>
            </div>
          </div>

          <div className="aspect-video">
            <video
              ref={videoRef}
              controls
              autoPlay
              muted   // 🔥 REQUIRED
              playsInline
              className="w-full h-full"
            />
          </div>
        </div>

        {/* CHAT */}
        <div className="md:w-[400px] flex flex-col border-l border-neutral-800">

          <div className="p-3 border-b text-sm">
            👁 {viewerCount} watching
          </div>

          {chatLocked && !isAdmin && (
            <div className="bg-red-600 text-center text-xs py-1">
              Chat locked
            </div>
          )}

          {muted && (
            <div className="bg-yellow-600 text-center text-xs py-1">
              Muted ({muteSeconds}s)
            </div>
          )}

          <div ref={chatRef} className="flex-1 overflow-y-auto p-3 space-y-2">
            {messages.map((m) => (
              <div key={m.id} className="p-2 bg-neutral-900 rounded text-sm">

                <div className="flex justify-between">

                  <div>
                    <b className={
                      m.role === "ADMIN"
                        ? "text-red-400"
                        : m.role === "GUEST"
                        ? "text-green-400"
                        : "text-blue-400"
                    }>
                      {m.user}
                    </b>: {m.message}
                  </div>

                  {isAdmin && !m.deleted && (
                    <div className="flex gap-2 text-xs">

                      {/* Admin msg → delete only */}
                      {m.role === "ADMIN" && (
                        <button onClick={() => deleteMsg(m.id)} className="text-red-400">❌</button>
                      )}

                      {/* Others → delete + mute */}
                      {m.role !== "ADMIN" && (
                        <>
                          <button onClick={() => deleteMsg(m.id)} className="text-red-400">❌</button>
                          <button onClick={() => muteUser(m.userId)} className="text-yellow-400">🔇</button>
                        </>
                      )}

                    </div>
                  )}

                </div>
              </div>
            ))}
          </div>

          <div className="p-2 flex gap-2 border-t">
            <input
              value={input}
              disabled={muted || (!isAdmin && chatLocked)}
              onChange={(e) => setInput(e.target.value)}
              className="flex-1 px-3 py-2 bg-neutral-800 rounded text-sm"
              placeholder={
                muted
                  ? "Muted..."
                  : chatLocked && !isAdmin
                  ? "Chat locked"
                  : "Type message"
              }
              onKeyDown={(e) => e.key === "Enter" && send()}
            />

            <button
              onClick={send}
              disabled={muted || (!isAdmin && chatLocked)}
              className="px-4 bg-blue-500 rounded text-sm"
            >
              Send
            </button>
          </div>

        </div>
      </div>

      {copied && (
        <div className="fixed bottom-6 right-6 bg-green-600 px-4 py-2 rounded">
          Link copied ✓
        </div>
      )}
    </>
  );
}