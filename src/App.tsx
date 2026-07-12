import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Maximize, Share2, Copy, Check, Trash2 } from 'lucide-react';
import { useParams, useNavigate, Routes, Route } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';

interface ServerFinger {
  clientId: string;
  fingerId: number;
  x: number;
  y: number;
  color: string;
}

type Phase = 'idle' | 'waiting' | 'choosing' | 'selected';

const vibrate = (pattern: number | number[]) => {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(pattern);
    } catch (e) {
      // ignore
    }
  }
};

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || '';

function Home() {
  const [title, setTitle] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const createRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch(`${BACKEND_URL}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      });
      const data = await res.json();
      
      const tokens = JSON.parse(localStorage.getItem('adminTokens') || '{}');
      tokens[data.roomId] = data.adminToken;
      localStorage.setItem('adminTokens', JSON.stringify(tokens));
      
      navigate(`/room/${data.roomId}`);
    } catch (error) {
      console.error("Failed to create room", error);
      setLoading(false);
    }
  };

  return (
    <div className="w-full h-[100dvh] bg-neutral-950 flex items-center justify-center p-6 font-sans">
      <motion.div 
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md bg-neutral-900 border border-neutral-800 rounded-3xl p-8 shadow-2xl"
      >
        <div className="text-center mb-8">
          <h1 className="text-3xl font-medium tracking-tight text-white mb-2">قرعة الأصابع الحية</h1>
          <p className="text-neutral-400">شارك غرفتك مع أصدقائك وضعوا أصابعكم معاً في وقت واحد</p>
        </div>
        
        <form onSubmit={createRoom} className="space-y-6">
          <div>
            <label className="block text-sm font-medium text-neutral-400 mb-2 text-right">عنوان الغرفة (اختياري)</label>
            <input 
              type="text" 
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مثال: من سيدفع الفاتورة؟"
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-3 text-white placeholder:text-neutral-600 focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all text-right"
              dir="rtl"
            />
          </div>
          
          <button 
            type="submit" 
            disabled={loading}
            className="w-full bg-blue-600 hover:bg-blue-700 text-white font-medium py-3 rounded-xl transition-all disabled:opacity-50"
          >
            {loading ? 'جاري الإنشاء...' : 'إنشاء غرفة جديدة'}
          </button>
        </form>
      </motion.div>
    </div>
  );
}

function Room() {
  const { roomId } = useParams<{ roomId: string }>();
  const navigate = useNavigate();
  const [socket, setSocket] = useState<Socket | null>(null);
  
  const [title, setTitle] = useState('');
  const [fingers, setFingers] = useState<ServerFinger[]>([]);
  const [phase, setPhase] = useState<Phase>('idle');
  const [winner, setWinner] = useState<{ clientId: string; fingerId: number } | null>(null);
  const [highlightedFingerId, setHighlightedFingerId] = useState<string | null>(null);
  
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [waitingStartTime, setWaitingStartTime] = useState<number>(0);
  const [copied, setCopied] = useState(false);

  const [isAdmin, setIsAdmin] = useState(false);
  const [adminToken, setAdminToken] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const cycleIntervalRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    const tokens = JSON.parse(localStorage.getItem('adminTokens') || '{}');
    if (roomId && tokens[roomId]) {
      setIsAdmin(true);
      setAdminToken(tokens[roomId]);
    }
  }, [roomId]);

  // Load room title
  useEffect(() => {
    fetch(`${BACKEND_URL}/api/rooms/${roomId}`)
      .then(res => res.json())
      .then(data => {
        if (data.title) setTitle(data.title);
      })
      .catch(console.error);
  }, [roomId]);

  // Setup Socket
  useEffect(() => {
    const newSocket = io(BACKEND_URL || undefined);
    setSocket(newSocket);
    
    newSocket.on('connect', () => {
      newSocket.emit('join_room', roomId);
    });

    newSocket.on('room_state', (state: { phase: Phase, fingers: ServerFinger[], winner: any }) => {
      setPhase(prevPhase => {
        if (prevPhase !== 'waiting' && state.phase === 'waiting') {
          setWaitingStartTime(Date.now());
          vibrate(10);
        }
        if (prevPhase !== 'choosing' && state.phase === 'choosing') {
          vibrate(20);
        }
        if (prevPhase !== 'selected' && state.phase === 'selected') {
          vibrate([50, 50, 150]);
        }
        return state.phase;
      });
      setFingers(state.fingers);
      setWinner(state.winner);
    });

    newSocket.on('room_closed', () => {
      alert('تم إغلاق الغرفة من قبل صانعها.');
      navigate('/');
    });

    return () => {
      newSocket.disconnect();
    };
  }, [roomId, navigate]);

  // Choosing animation logic
  useEffect(() => {
    if (phase === 'choosing') {
      let cycleCount = 0;
      cycleIntervalRef.current = setInterval(() => {
        if (fingers.length > 0) {
          const f = fingers[cycleCount % fingers.length];
          setHighlightedFingerId(`${f.clientId}-${f.fingerId}`);
          cycleCount++;
          vibrate(15);
        }
      }, 150);
    } else {
      if (cycleIntervalRef.current) clearInterval(cycleIntervalRef.current);
      setHighlightedFingerId(null);
    }
    return () => {
      if (cycleIntervalRef.current) clearInterval(cycleIntervalRef.current);
    };
  }, [phase, fingers]);

  useEffect(() => {
    const preventDefault = (e: Event) => {
      if (e.type !== 'click') e.preventDefault();
    };
    
    document.addEventListener('touchmove', preventDefault, { passive: false });
    document.addEventListener('contextmenu', preventDefault, { passive: false });
    
    const onFullscreenChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFullscreenChange);

    return () => {
      document.removeEventListener('touchmove', preventDefault);
      document.removeEventListener('contextmenu', preventDefault);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  }, []);

  const updateLocalTouches = (touchList: React.TouchList) => {
    if (!socket || !containerRef.current) return;
    
    const rect = containerRef.current.getBoundingClientRect();
    const localFingers = [];
    
    for (let i = 0; i < touchList.length; i++) {
      const t = touchList[i];
      // Normalize coordinates
      const x = (t.clientX - rect.left) / rect.width;
      const y = (t.clientY - rect.top) / rect.height;
      localFingers.push({ id: t.identifier, x, y });
    }
    
    socket.emit('update_fingers', localFingers);
  };

  const handleTouchStart = (e: React.TouchEvent) => updateLocalTouches(e.touches);
  const handleTouchMove = (e: React.TouchEvent) => updateLocalTouches(e.touches);
  const handleTouchEnd = (e: React.TouchEvent) => updateLocalTouches(e.touches);
  const handleTouchCancel = (e: React.TouchEvent) => updateLocalTouches(e.touches);

  const toggleFullscreen = async () => {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen().catch(() => {});
    } else {
      await document.exitFullscreen().catch(() => {});
    }
  };
  
  const copyLink = async () => {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({
          title: title || 'قرعة الأصابع',
          text: 'انضم إلي في قرعة الأصابع!',
          url: url,
        });
      } catch (err) {
        // user cancelled share
      }
    } else {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const closeRoom = () => {
    if (socket && adminToken) {
      if (window.confirm('هل أنت متأكد من إغلاق الغرفة؟ سيتم طرد جميع المشاركين.')) {
        socket.emit('close_room', { adminToken });
      }
    }
  };

  const getVariant = (finger: ServerFinger) => {
    const id = `${finger.clientId}-${finger.fingerId}`;
    if (phase === 'selected') {
      return winner && winner.clientId === finger.clientId && winner.fingerId === finger.fingerId 
        ? 'selected' 
        : 'unselected';
    }
    if (phase === 'choosing') return id === highlightedFingerId ? 'choosing_highlighted' : 'choosing_normal';
    return 'waiting';
  };

  const winnerFinger = winner ? fingers.find(f => f.clientId === winner.clientId && f.fingerId === winner.fingerId) : null;

  return (
    <div 
      ref={containerRef}
      className="w-full h-[100dvh] bg-neutral-950 text-white overflow-hidden relative select-none font-sans"
      style={{ touchAction: 'none' }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
    >
      <AnimatePresence>
        {!isFullscreen && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="absolute top-[env(safe-area-inset-top,1rem)] inset-x-0 z-50 flex items-center justify-between px-6 py-4 pointer-events-none"
          >
            <div className="pointer-events-auto flex gap-2">
               <button
                  onClick={(e) => { e.stopPropagation(); toggleFullscreen(); }}
                  className="p-3 bg-white/10 hover:bg-white/20 rounded-full backdrop-blur-md transition-colors"
                >
                  <Maximize className="w-5 h-5 text-white" />
                </button>
                <button
                  onClick={(e) => { e.stopPropagation(); copyLink(); }}
                  className="p-3 bg-white/10 hover:bg-white/20 rounded-full backdrop-blur-md transition-colors flex items-center gap-2"
                >
                  {copied ? <Check className="w-5 h-5 text-green-400" /> : <Share2 className="w-5 h-5 text-white" />}
                </button>
                {isAdmin && (
                  <button
                    onClick={(e) => { e.stopPropagation(); closeRoom(); }}
                    className="p-3 bg-red-500/20 hover:bg-red-500/40 rounded-full backdrop-blur-md transition-colors flex items-center gap-2 ml-2"
                  >
                    <Trash2 className="w-5 h-5 text-red-400" />
                  </button>
                )}
            </div>
            
            <div className="text-right">
              {title && <h2 className="text-lg font-medium text-white/90">{title}</h2>}
              <div className="text-sm text-neutral-400 bg-white/5 px-3 py-1 rounded-full mt-1">
                غرفة: {roomId}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="absolute inset-0 flex items-center justify-center pointer-events-none px-6">
        <AnimatePresence>
          {fingers.length === 0 && (
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="text-center"
            >
              <h1 className="text-4xl font-medium tracking-tight text-white/90 mb-4">بانتظار المشاركين</h1>
              <p className="text-neutral-400 text-xl mb-6">شارك الرابط مع أصدقائك وضعوا أصابعكم على الشاشة معاً</p>
            </motion.div>
          )}
          {fingers.length === 1 && phase === 'idle' && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="text-center text-neutral-400 text-2xl font-medium"
            >
              بانتظار المزيد من الأصابع...
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {fingers.map(finger => (
          <motion.div
            key={`${finger.clientId}-${finger.fingerId}`}
            initial="initial"
            animate={getVariant(finger)}
            variants={{
              initial: { scale: 0, opacity: 0 },
              waiting: { scale: 1, opacity: 1, boxShadow: `0 0 20px ${finger.color}40` },
              choosing_highlighted: { scale: 1.3, opacity: 1, boxShadow: `0 0 50px ${finger.color}` },
              choosing_normal: { scale: 0.9, opacity: 0.5, boxShadow: `0 0 0px ${finger.color}00` },
              selected: { scale: 2.5, opacity: 1, boxShadow: `0 0 100px ${finger.color}`, zIndex: 40 },
              unselected: { scale: 0, opacity: 0 }
            }}
            transition={{ 
              type: 'spring', 
              damping: 20, 
              stiffness: 300,
              opacity: { duration: 0.2 }
            }}
            className="absolute rounded-full pointer-events-none"
            style={{
              left: `${finger.x * 100}%`,
              top: `${finger.y * 100}%`,
              x: '-50%',
              y: '-50%',
              width: 80,
              height: 80,
              backgroundColor: finger.color,
            }}
          >
            {/* Expanding Ring Indicator during waiting phase */}
            {phase === 'waiting' && (
              <motion.div
                key={`ring-${finger.clientId}-${finger.fingerId}-${waitingStartTime}`}
                initial={{ scale: 1, opacity: 1, borderWidth: '4px' }}
                animate={{ scale: 2.5, opacity: 0, borderWidth: '0px' }}
                transition={{ duration: 2, ease: "easeOut" }}
                className="absolute inset-0 rounded-full border-solid"
                style={{ borderColor: finger.color }}
              />
            )}
          </motion.div>
        ))}
      </AnimatePresence>

      {/* Full screen flash effect on selection */}
      <AnimatePresence>
        {phase === 'selected' && winnerFinger && (
          <motion.div
            initial={{ opacity: 0.4 }}
            animate={{ opacity: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1 }}
            className="absolute inset-0 pointer-events-none z-30"
            style={{ 
              backgroundColor: winnerFinger.color
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/room/:roomId" element={<Room />} />
    </Routes>
  );
}
