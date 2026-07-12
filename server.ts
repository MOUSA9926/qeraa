import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { Server } from "socket.io";
import { createServer } from "http";
import { v4 as uuidv4 } from "uuid";

interface ServerFinger {
  clientId: string;
  fingerId: number;
  x: number;
  y: number;
  color: string;
}

interface Room {
  id: string;
  title: string;
  fingers: ServerFinger[];
  phase: "idle" | "waiting" | "choosing" | "selected";
  winner: { clientId: string; fingerId: number } | null;
  waitingTimer: NodeJS.Timeout | null;
  choosingTimer: NodeJS.Timeout | null;
  adminToken: string;
}

const rooms = new Map<string, Room>();

const COLORS = [
  "#ef4444", "#3b82f6", "#10b981", "#f59e0b", "#8b5cf6",
  "#ec4899", "#06b6d4", "#f97316", "#84cc16", "#d946ef",
];

async function startServer() {
  const app = express();
  const PORT = 3000;
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: { 
      origin: ["http://localhost:3000", "https://fingerchooser1.netlify.app", "*"],
      methods: ["GET", "POST"]
    },
  });

  app.use(express.json());
  
  // Enable CORS for Express APIs
  app.use((req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept");
    res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    if (req.method === 'OPTIONS') {
      return res.sendStatus(200);
    }
    next();
  });

  // API to get or create a room
  app.post("/api/rooms", (req, res) => {
    const { title } = req.body;
    const roomId = uuidv4().substring(0, 8);
    const adminToken = uuidv4();
    rooms.set(roomId, {
      id: roomId,
      title: title || "قرعة بدون عنوان",
      fingers: [],
      phase: "idle",
      winner: null,
      waitingTimer: null,
      choosingTimer: null,
      adminToken,
    });
    res.json({ roomId, adminToken });
  });

  app.get("/api/rooms/:id", (req, res) => {
    const room = rooms.get(req.params.id);
    if (!room) {
      return res.status(404).json({ error: "Room not found" });
    }
    res.json({ id: room.id, title: room.title });
  });

  io.on("connection", (socket) => {
    let currentRoomId: string | null = null;

    const clearTimers = (room: Room) => {
      if (room.waitingTimer) clearTimeout(room.waitingTimer);
      if (room.choosingTimer) clearTimeout(room.choosingTimer);
      room.waitingTimer = null;
      room.choosingTimer = null;
    };

    const broadcastRoomState = (room: Room) => {
      io.to(room.id).emit("room_state", {
        phase: room.phase,
        fingers: room.fingers,
        winner: room.winner,
      });
    };

    const updatePhase = (room: Room, newPhase: Room["phase"]) => {
      room.phase = newPhase;
      if (newPhase === "idle" || newPhase === "waiting") {
        room.winner = null;
      }
      broadcastRoomState(room);
    };

    socket.on("join_room", (roomId: string) => {
      const room = rooms.get(roomId);
      if (room) {
        socket.join(roomId);
        currentRoomId = roomId;
        // Send current state to the joined user
        socket.emit("room_state", {
          phase: room.phase,
          fingers: room.fingers,
          winner: room.winner,
        });
      } else {
        socket.emit("error", "Room not found");
      }
    });

    socket.on("close_room", ({ adminToken }: { adminToken: string }) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (room && room.adminToken === adminToken) {
        clearTimers(room);
        io.to(currentRoomId).emit("room_closed");
        rooms.delete(currentRoomId);
      }
    });

    socket.on("update_fingers", (clientFingers: { id: number; x: number; y: number }[]) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room) return;

      const previousFingersCount = room.fingers.length;

      // Filter out fingers from this client
      const otherFingers = room.fingers.filter((f) => f.clientId !== socket.id);
      
      // Preserve colors for existing fingers from this client
      const previousClientFingers = room.fingers.filter((f) => f.clientId === socket.id);
      
      const newFingers = clientFingers.map((cf) => {
        const existing = previousClientFingers.find((pf) => pf.fingerId === cf.id);
        if (existing) {
          return { ...existing, x: cf.x, y: cf.y };
        } else {
          // Assign a new color
          const usedColors = [...otherFingers, ...previousClientFingers].map((f) => f.color);
          const availableColors = COLORS.filter((c) => !usedColors.includes(c));
          const color = availableColors.length > 0 
            ? availableColors[0] 
            : COLORS[Math.floor(Math.random() * COLORS.length)];
            
          return {
            clientId: socket.id,
            fingerId: cf.id,
            x: cf.x,
            y: cf.y,
            color,
          };
        }
      });

      room.fingers = [...otherFingers, ...newFingers];

      // Logic for changing phases based on fingers
      const totalFingers = room.fingers.length;
      let stateChanged = false;

      // If finger removed or phase is choosing/selected
      if (room.phase === "choosing" || room.phase === "selected") {
        if (newFingers.length < previousClientFingers.length || totalFingers < 2) {
          clearTimers(room);
          updatePhase(room, totalFingers >= 2 ? "waiting" : "idle");
          stateChanged = true;
        } else if (newFingers.length > previousClientFingers.length) {
           clearTimers(room);
           updatePhase(room, "waiting");
           stateChanged = true;
        }
      }

      if (room.phase === "idle" || room.phase === "waiting") {
        if (totalFingers < 2 && room.phase !== "idle") {
          clearTimers(room);
          updatePhase(room, "idle");
          stateChanged = true;
        } else if (totalFingers >= 2 && (newFingers.length !== previousClientFingers.length || room.phase === "idle")) {
          clearTimers(room);
          updatePhase(room, "waiting");
          stateChanged = true;

          room.waitingTimer = setTimeout(() => {
            if (room.phase !== "waiting") return;
            updatePhase(room, "choosing");

            room.choosingTimer = setTimeout(() => {
              if (room.phase !== "choosing") return;
              
              if (room.fingers.length >= 2) {
                const winnerFinger = room.fingers[Math.floor(Math.random() * room.fingers.length)];
                room.winner = { clientId: winnerFinger.clientId, fingerId: winnerFinger.fingerId };
                updatePhase(room, "selected");
              } else {
                updatePhase(room, "idle");
              }
            }, 2500); // 2.5s for choosing animation
          }, 2000); // 2s wait before choosing
        }
      }

      // If state changed, the updatePhase function broadcasted the state.
      // If only coordinates changed, we just broadcast the fingers.
      if (!stateChanged) {
        broadcastRoomState(room);
      }
    });

    socket.on("disconnect", () => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room) return;

      const previousFingersCount = room.fingers.length;
      room.fingers = room.fingers.filter((f) => f.clientId !== socket.id);
      
      const totalFingers = room.fingers.length;
      
      if (previousFingersCount !== totalFingers) {
        if (room.phase === "choosing" || room.phase === "selected") {
          clearTimers(room);
          updatePhase(room, totalFingers >= 2 ? "waiting" : "idle");
        } else if (room.phase === "waiting") {
           if (totalFingers < 2) {
              clearTimers(room);
              updatePhase(room, "idle");
           } else {
              // Restart timer
              clearTimers(room);
              updatePhase(room, "waiting");
              room.waitingTimer = setTimeout(() => {
                if (room.phase !== "waiting") return;
                updatePhase(room, "choosing");

                room.choosingTimer = setTimeout(() => {
                  if (room.phase !== "choosing") return;
                  if (room.fingers.length >= 2) {
                    const winnerFinger = room.fingers[Math.floor(Math.random() * room.fingers.length)];
                    room.winner = { clientId: winnerFinger.clientId, fingerId: winnerFinger.fingerId };
                    updatePhase(room, "selected");
                  } else {
                    updatePhase(room, "idle");
                  }
                }, 2500);
              }, 2000);
           }
        } else {
            broadcastRoomState(room);
        }
      }

      // Cleanup empty rooms
      if (room.fingers.length === 0 && io.sockets.adapter.rooms.get(currentRoomId)?.size === 0) {
        clearTimers(room);
        rooms.delete(currentRoomId);
      }
    });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
}

startServer();
