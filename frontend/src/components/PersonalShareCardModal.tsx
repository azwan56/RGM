"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { X, Camera, Download, RefreshCw, MapPin, Mountain, Sparkles, Trophy } from "lucide-react";
import apiClient from "@/lib/apiClient";

interface PersonalShareCardModalProps {
  open: boolean;
  onClose: () => void;
  uid?: string;
  activityId?: string;
  raceId?: string;
}

export default function PersonalShareCardModal({
  open,
  onClose,
  uid,
  activityId,
  raceId,
}: PersonalShareCardModalProps) {
  const [loading, setLoading] = useState(false);
  const [shareData, setShareData] = useState<any>(null);
  const [cardMode, setCardMode] = useState<"workout" | "race">(raceId ? "race" : "workout");
  const [recentRuns, setRecentRuns] = useState<any[]>([]);
  const [completedRaces, setCompletedRaces] = useState<any[]>([]);
  const [selectedActId, setSelectedActId] = useState<string>(activityId || "");
  const [selectedRaceId, setSelectedRaceId] = useState<string>(raceId || "");

  type PosterStyleKey = "revival" | "zine" | "neon";
  type FontStyleKey = "handwriting" | "athletic" | "bold";
  const [cardStyle, setCardStyle] = useState<PosterStyleKey>("revival");
  const [fontStyle, setFontStyle] = useState<FontStyleKey>("handwriting");

  const [revivedPhotoDataUrl, setRevivedPhotoDataUrl] = useState<string>("");
  const [revivingPhoto, setRevivingPhoto] = useState<boolean>(false);
  const [useRevivedPhoto, setUseRevivedPhoto] = useState<boolean>(false);
  const [zinePhotoDataUrl, setZinePhotoDataUrl] = useState<string>("");
  const [useZinePhoto, setUseZinePhoto] = useState<boolean>(false);

  const [overlayMode, setOverlayMode] = useState<"both" | "telemetry" | "map" | "elevation" | "none">("both");
  const [trackPosition, setTrackPosition] = useState<"corner" | "center">("corner");
  const [showDailyPlan, setShowDailyPlan] = useState<boolean>(false);

  const [commentaryOptions, setCommentaryOptions] = useState<Array<{ key: string; label: string; text: string }>>([]);
  const [activeCommKey, setActiveCommKey] = useState<string>("punchy");
  const [customCommentary, setCustomCommentary] = useState<string>("");

  const [userPhotoDataUrl, setUserPhotoDataUrl] = useState<string>("");
  const [photoFocusX, setPhotoFocusX] = useState<number>(0.5);
  const [photoFocusY, setPhotoFocusY] = useState<number>(0.18);
  const [autoFocusX, setAutoFocusX] = useState<number>(0.5);
  const [autoFocusY, setAutoFocusY] = useState<number>(0.18);
  const [faceDetected, setFaceDetected] = useState<boolean>(false);
  const [detectingFace, setDetectingFace] = useState<boolean>(false);
  const [focusPreset, setFocusPreset] = useState<"auto" | "top" | "upper" | "center" | "bottom">("auto");
  const [hasCustomPhoto, setHasCustomPhoto] = useState<boolean>(false);

  const [posterDataUrl, setPosterDataUrl] = useState<string>("");
  const [isLightTheme, setIsLightTheme] = useState<boolean>(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const syncTheme = () => {
      setIsLightTheme(document.documentElement.classList.contains("theme-light"));
    };
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [open]);

  const fetchCardData = useCallback(
    async (actId?: string, rId?: string) => {
      if (!uid) return;
      let loggedInUid = "";
      try {
        const rawSess = typeof window !== "undefined" ? localStorage.getItem("rgm_auth_session") : null;
        if (rawSess) {
          const parsedSess = JSON.parse(rawSess);
          if (parsedSess?.user?.id) {
            loggedInUid = String(parsedSess.user.id).trim();
          }
        }
      } catch {}
      if (loggedInUid && String(uid).trim() !== loggedInUid) {
        onClose();
        return;
      }
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (loggedInUid) {
          qs.set("viewer_uid", loggedInUid);
        }
        if (rId) {
          qs.set("race_id", rId);
        } else if (actId) {
          qs.set("activity_id", actId);
        }
        const res = await apiClient.get(`/api/miniapp/personal-share-card/${encodeURIComponent(uid)}?${qs.toString()}`);
        const data = res.data;
        if (data?.success) {
          setShareData(data);
          setRecentRuns(data.recent_runs || []);
          setCompletedRaces(data.completed_races || []);
          if (data.card_mode === "race" && data.selected_race?.id) {
            setCardMode("race");
            setSelectedRaceId(String(data.selected_race.id));
            if (data.default_photo_base64 && !hasCustomPhoto) {
              setUserPhotoDataUrl(`data:image/jpeg;base64,${data.default_photo_base64}`);
              const df = data.default_photo_focus || {};
              const fx = typeof df.focus_x === "number" ? df.focus_x : 0.5;
              const fy = typeof df.focus_y === "number" ? df.focus_y : 0.18;
              setAutoFocusX(fx);
              setAutoFocusY(fy);
              setPhotoFocusX(fx);
              setPhotoFocusY(fy);
              setFaceDetected(!!df.face_detected);
              setFocusPreset("auto");
            }
          } else {
            setCardMode("workout");
            if (data.actual_data?.id) {
              setSelectedActId(data.actual_data.id);
            }
          }
          const isIvWorkout = Boolean(data.workout_telemetry?.is_interval);
          if (isIvWorkout) {
            setOverlayMode("telemetry");
          } else if (overlayMode === "telemetry" && !data.workout_telemetry?.has_splits && !data.workout_telemetry?.has_curve) {
            setOverlayMode("both");
          }

          const rawOpts: Array<{ key: string; label: string; text: string }> = Array.isArray(data.commentary_options) ? data.commentary_options : [];
          const opts = rawOpts.filter(
            (o) =>
              !(o.key === "phys" && String(o.label || "").includes("生理与负荷深评")) &&
              !(o.key === "journal" && String(o.label || "").includes("课目专项点评"))
          );
          setCommentaryOptions(opts);
          if (data.is_critique_hidden || opts.length === 0) {
            setActiveCommKey("none");
            setCustomCommentary("");
          } else if (activeCommKey === "none") {
            setActiveCommKey("none");
            setCustomCommentary("");
          } else {
            const prefKey = isIvWorkout ? "interval" : "punchy";
            const matchedOpt = opts.find((o) => o.key === prefKey) || opts.find((o) => o.key === "punchy") || opts[0];
            setActiveCommKey(matchedOpt?.key || "punchy");
            setCustomCommentary(matchedOpt?.text || data.punchy_commentary || data.canova_commentary || "");
          }
        }
      } catch (e) {
        console.error("Failed to fetch personal share card data:", e);
      } finally {
        setLoading(false);
      }
    },
    [uid, hasCustomPhoto, onClose]
  );

  useEffect(() => {
    if (open && uid) {
      if (raceId) {
        setCardMode("race");
        setSelectedRaceId(raceId);
        fetchCardData(undefined, raceId);
      } else {
        setCardMode("workout");
        setSelectedActId(activityId || "");
        fetchCardData(activityId, undefined);
      }
    }
  }, [open, uid, activityId, raceId, fetchCardData]);

  const detectFaceFocus = async (dataUrl: string) => {
    setDetectingFace(true);
    try {
      const res = await fetch("/api/miniapp/detect-face-focus", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image_base64: dataUrl }),
      });
      const data = await res.json();
      if (data?.success) {
        const fx = typeof data.focus_x === "number" ? data.focus_x : 0.5;
        const fy = typeof data.focus_y === "number" ? data.focus_y : 0.18;
        setAutoFocusX(fx);
        setAutoFocusY(fy);
        setPhotoFocusX(fx);
        setPhotoFocusY(fy);
        setFaceDetected(!!data.face_detected);
        setFocusPreset("auto");
      }
    } catch (_) {
    } finally {
      setDetectingFace(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setHasCustomPhoto(true);
        setUserPhotoDataUrl(reader.result);
        setRevivedPhotoDataUrl("");
        setUseRevivedPhoto(false);
        setZinePhotoDataUrl("");
        setUseZinePhoto(false);
        setPhotoFocusX(0.5);
        setPhotoFocusY(0.18);
        setAutoFocusX(0.5);
        setAutoFocusY(0.18);
        setFocusPreset("auto");
        detectFaceFocus(reader.result);
        if (cardStyle === "revival" || cardStyle === "zine") {
          handleRevivePhoto(reader.result, cardStyle);
        }
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRevivePhoto = async (overrideDataUrl?: string, targetStyle?: "revival" | "zine") => {
    const effStyle: "revival" | "zine" = targetStyle || (cardStyle === "zine" ? "zine" : "revival");
    const sourcePhoto = typeof overrideDataUrl === "string" && overrideDataUrl ? overrideDataUrl : userPhotoDataUrl;
    if (!sourcePhoto || revivingPhoto) return;
    setRevivingPhoto(true);
    try {
      const res = await apiClient.post(
        "/api/miniapp/revive-photo",
        { image_base64: sourcePhoto, style: effStyle },
        { timeout: 90000 }
      );
      if (res.data?.success && res.data?.image_base64) {
        const dataUrl = `data:image/jpeg;base64,${res.data.image_base64}`;
        if (effStyle === "zine") {
          setZinePhotoDataUrl(dataUrl);
          setUseZinePhoto(true);
          setCardStyle("zine");
        } else {
          setRevivedPhotoDataUrl(dataUrl);
          setUseRevivedPhoto(true);
          setCardStyle("revival");
          setFontStyle("handwriting");
        }
      }
    } catch (e) {
      console.error("Failed to stylize photo:", e);
    } finally {
      setRevivingPhoto(false);
    }
  };

  const applyFocusPreset = (preset: "auto" | "top" | "upper" | "center" | "bottom") => {
    setFocusPreset(preset);
    if (preset === "auto") {
      setPhotoFocusX(autoFocusX);
      setPhotoFocusY(autoFocusY);
    } else if (preset === "top") {
      setPhotoFocusY(0.06);
    } else if (preset === "upper") {
      setPhotoFocusY(0.18);
    } else if (preset === "center") {
      setPhotoFocusY(0.5);
    } else if (preset === "bottom") {
      setPhotoFocusY(0.78);
    }
  };

  useEffect(() => {
    if (!open || !shareData) return;

    const loadImage = (src: string): Promise<HTMLImageElement | null> => {
      return new Promise((resolve) => {
        if (!src) return resolve(null);
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        const isBase64 = src.startsWith("data:") || src.startsWith("blob:");
        img.src = isBase64 ? src : `${src}${src.includes("?") ? "&" : "?"}cors=1`;
      });
    };

    const drawRoundRect = (
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      w: number,
      h: number,
      r: number,
      fill?: string,
      stroke?: string,
      lineWidth = 1.5
    ) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (stroke) {
        ctx.lineWidth = lineWidth;
        ctx.strokeStyle = stroke;
        ctx.stroke();
      }
    };

    const makeFont = (size: number, weight: "normal" | "bold" | "900" = "normal", isNumeric = false) => {
      const sz = Math.round(size);
      if (fontStyle === "handwriting") {
        const hwWeight = weight === "normal" ? "400" : "700";
        if (isNumeric) {
          return `${hwWeight} ${sz}px "RGMHandwritingEn", "RGMHandwriting", "Kaiti SC", "STKaiti", cursive`;
        }
        return `${hwWeight} ${sz}px "RGMHandwriting", "Kaiti SC", "STKaiti", "KaiTi", cursive`;
      }
      if (fontStyle === "athletic") {
        if (isNumeric) {
          return `italic ${weight === "normal" ? "bold" : weight} ${sz}px "DIN Alternate", "Barlow Condensed", "Arial Narrow", "PingFang SC", sans-serif`;
        }
        return `${weight === "900" ? "bold" : weight} ${sz}px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`;
      }
      // "bold" modern sans
      return `${weight} ${sz}px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`;
    };

    const drawWrappedText = (
      ctx: CanvasRenderingContext2D,
      text: string,
      x: number,
      y: number,
      maxWidth: number,
      lineHeight: number,
      maxLines = 3
    ) => {
      const chars = Array.from(text || "");
      let line = "";
      let lineCount = 0;
      let curY = y;

      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        if (ch === "\n") {
          ctx.fillText(line, x, curY);
          line = "";
          curY += lineHeight;
          lineCount++;
          if (lineCount >= maxLines) return;
          continue;
        }
        const testLine = line + ch;
        if (ctx.measureText(testLine).width > maxWidth && line.length > 0) {
          if (lineCount === maxLines - 1) {
            ctx.fillText(line.slice(0, Math.max(1, line.length - 1)) + "…", x, curY);
            return;
          }
          ctx.fillText(line, x, curY);
          line = ch;
          curY += lineHeight;
          lineCount++;
        } else {
          line = testLine;
        }
      }
      if (line) {
        ctx.fillText(line, x, curY);
      }
    };

    let cancelled = false;
    const render = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const W = 750;
      const H = 1260;
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const d = shareData;
      const usr = d.user || {};
      const plan = d.day_plan || {};
      const act = d.actual_data || {};
      const trk = d.track_overlay || {};
      const isRace = !!(plan.is_race || d.card_mode === "race");

      const isRevival = cardStyle === "revival";
      const isZine = cardStyle === "zine";
      const isPaperEditorial = isRevival || isZine;
      const activeUserPhoto =
        isZine && useZinePhoto && zinePhotoDataUrl
          ? zinePhotoDataUrl
          : isRevival && useRevivedPhoto && revivedPhotoDataUrl
          ? revivedPhotoDataUrl
          : userPhotoDataUrl;

      // Primary server-side retina render for Revival & Zine templates (real LongCang+PatrickHand / NotoSerifSC+CourierPrime TTF fonts)
      if (isPaperEditorial) {
        try {
          const isStyledReady = isZine
            ? Boolean(userPhotoDataUrl && useZinePhoto && zinePhotoDataUrl)
            : Boolean(userPhotoDataUrl && useRevivedPhoto && revivedPhotoDataUrl);
          const isRaw = isZine
            ? Boolean(userPhotoDataUrl && !zinePhotoDataUrl)
            : Boolean(userPhotoDataUrl && !isStyledReady);
          const planText = isRace
            ? `目标 ${plan.target_time || "完赛"}${plan.badge_text ? ` · ${plan.badge_text}` : ""}`
            : `计划 ${plan.distance_km || 0}km · 达成 ${Number(act.completion_pct || 0)}%`;
          const fallbackQuote = d.punchy_commentary || d.canova_commentary || "";
          const rawComm = activeCommKey === "none" ? "" : (customCommentary || fallbackQuote).trim();
          const renderRes = await apiClient.post("/api/miniapp/render-revival-poster", {
            poster_style: cardStyle,
            font_style: fontStyle,
            illustration_base64: activeUserPhoto || "",
            is_raw_photo: isRaw,
            photo_focus_x: photoFocusX,
            photo_focus_y: photoFocusY,
            runner_name: String(usr.display_name || "跑者"),
            avatar_base64: usr.avatar_base64 || "",
            qrcode_base64: d.qrcode_base64 || "",
            date_str: String(act.date || plan.date || ""),
            title: String(act.name || (isRace ? "比赛完赛手记" : "晨间慢跑")),
            distance_km: Number(act.distance_km || 0),
            avg_pace_str: String(act.avg_pace_str || "—"),
            duration_str: String(act.duration_str || "00:00"),
            moving_time_str: String(act.moving_time_str || act.duration_str || "00:00"),
            elapsed_time_str: String(act.elapsed_time_str || act.duration_str || "00:00"),
            rest_time_str: String(act.rest_time_str || "00:00"),
            rest_time_seconds: Math.max(
              0,
              Math.round(
                Number(
                  act.rest_time_seconds ??
                    Math.max(0, Number(act.elapsed_time_seconds || 0) - Number(act.moving_time_seconds || 0))
                )
              )
            ),
            avg_hr: act.average_heartrate ? Number(act.average_heartrate) : null,
            elevation_gain_m: Number(act.elevation_gain_meters || 0),
            is_race: isRace,
            show_daily_plan: showDailyPlan,
            plan_text: planText,
            highlight_tag: String(d.highlight_tag || d.verdict_badge || ""),
            commentary: rawComm,
            is_critique_hidden: Boolean(d.is_critique_hidden),
            hide_commentary: activeCommKey === "none",
          });
          if (!cancelled && renderRes.data?.success && renderRes.data?.image_base64) {
            setPosterDataUrl(`data:image/jpeg;base64,${renderRes.data.image_base64}`);
            return;
          }
        } catch (srvErr) {
          console.warn("Web render-revival-poster fallback to local canvas:", srvErr);
        }
        if (cancelled) return;
      }

      // Ensure handwriting web fonts are loaded before local fallback canvas paint when active
      if ((fontStyle === "handwriting" || cardStyle === "revival") && typeof document !== "undefined" && (document as any).fonts?.load) {
        try {
          await Promise.race([
            Promise.all([
              (document as any).fonts.load('24px "RGMHandwriting"'),
              (document as any).fonts.load('24px "RGMHandwritingEn"'),
            ]),
            new Promise((resolve) => setTimeout(resolve, 2500)),
          ]);
        } catch (_) {}
      }

      const [photoImg, revivalDefaultImg, qrImg, avatarImg] = await Promise.all([
        loadImage(activeUserPhoto),
        isPaperEditorial && !activeUserPhoto
          ? loadImage(isZine ? "/defaults/zine-runner.jpg" : "/defaults/revival-runner.jpg")
          : Promise.resolve(null),
        loadImage(d.qrcode_base64 ? `data:image/jpeg;base64,${d.qrcode_base64}` : d.qrcode_url || ""),
        loadImage(usr.avatar_base64 ? `data:image/jpeg;base64,${usr.avatar_base64}` : usr.avatar_url || ""),
      ]);
      if (cancelled) return;

      // ── Dedicated Photo-Revival / Minimal-Zine Paper Poster Fallback ──
      if (isPaperEditorial) {
        const paperBg = isZine ? "#F0E6D0" : "#F7F6F0";
        const paperRgbaZero = isZine ? "rgba(240,230,208,0)" : "rgba(247,246,240,0)";
        const paperRgbaOne = isZine ? "rgba(240,230,208,1)" : "rgba(247,246,240,1)";
        const paperAccentHex = isZine ? "#C83E2B" : "#C2410C";
        const paperSubtleHex = isZine ? "#746D60" : "#8C857B";
        const paperDarkHex = isZine ? "#24211D" : "#1C1917";
        const paperBodyHex = isZine ? "#34302A" : "#292524";
        ctx.fillStyle = paperBg;
        ctx.fillRect(0, 0, W, H);

        let seed = 13579;
        for (let i = 0; i < (isZine ? 900 : 650); i++) {
          seed = (seed * 9301 + 49297) % 233280;
          const rx = (seed / 233280) * W;
          seed = (seed * 9301 + 49297) % 233280;
          const ry = (seed / 233280) * H;
          ctx.fillStyle = isZine
            ? i % 3 === 0
              ? "rgba(162, 154, 128, 0.34)"
              : "rgba(196, 176, 132, 0.32)"
            : i % 2 === 0
            ? "rgba(216, 211, 200, 0.38)"
            : "rgba(255, 255, 255, 0.50)";
          ctx.fillRect(rx, ry, i % 3 === 0 ? 2 : 1.5, 1.5);
        }

        const pPadX = isZine ? 56 : 68;
        const pContentW = W - pPadX * 2;
        const runnerNameRv = String(usr.display_name || "跑者").slice(0, 12);
        const dateDotStr = String(act.date || plan.date || "").replace(/-/g, ".");
        const runTitleRv = String(act.name || (isRace ? "比赛完赛手记" : "晨间慢跑")).trim();
        const distRv = Number(act.distance_km || 0).toFixed(2);
        const paceRv = String(act.avg_pace_str || "—");
        const durRv = String(act.duration_str || "00:00");
        const restSecRv = Number(
          act.rest_time_seconds ??
            Math.max(0, Number(act.elapsed_time_seconds || 0) - Number(act.moving_time_seconds || 0))
        );
        const hasRestRv = restSecRv >= 60;
        const movStrRv = String(act.moving_time_str || durRv);
        const elapStrRv = String(act.elapsed_time_str || movStrRv);
        const restStrRv = String(act.rest_time_str || "00:00");
        const hrRv = act.average_heartrate ? `心率 ${act.average_heartrate} bpm` : "";
        const elevRv = Number(act.elevation_gain_meters || 0) > 0 ? `爬升 +${Math.round(Number(act.elevation_gain_meters))}m` : "";

        const fitHandText = (
          text: string,
          x: number,
          y: number,
          maxWidth: number,
          maxFont: number,
          minFont: number,
          bold = false,
          isNum = false,
          align: "left" | "right" = "left"
        ) => {
          const clean = String(text || "").trim();
          if (!clean || maxWidth <= 10) return;
          let sz = maxFont;
          while (sz > minFont) {
            ctx.font = makeFont(sz, bold ? "bold" : "normal", isNum);
            if (ctx.measureText(clean).width <= maxWidth) break;
            sz -= 1;
          }
          ctx.font = makeFont(sz, bold ? "bold" : "normal", isNum);
          let out = clean;
          if (ctx.measureText(out).width > maxWidth) {
            const chars = Array.from(clean);
            out = "";
            for (const ch of chars) {
              if (ctx.measureText(out + ch + "…").width > maxWidth) break;
              out += ch;
            }
            out = (out || chars[0] || "") + "…";
          }
          ctx.textAlign = align;
          ctx.fillText(out, x, y);
          ctx.textAlign = "left";
        };

        // Zone 1: Upper-Left Metrics & Top-Right Runner Signature
        ctx.fillStyle = paperSubtleHex;
        ctx.font = makeFont(isZine ? 15 : 17, "normal", true);
        ctx.fillText(`${isRace ? "RACE ARCHIVE" : "MORNING RUN"} / ${dateDotStr}`, pPadX, 82);

        const avSz = 40;
        const avX = W - pPadX - avSz;
        const avY = 62;
        if (avatarImg) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(avX + avSz / 2, avY + avSz / 2, avSz / 2, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(avatarImg, avX, avY, avSz, avSz);
          ctx.restore();
          ctx.beginPath();
          ctx.arc(avX + avSz / 2, avY + avSz / 2, avSz / 2, 0, Math.PI * 2);
          ctx.strokeStyle = isZine ? "#C6BCA6" : "#D6D3C9";
          ctx.lineWidth = 1.2;
          ctx.stroke();
        } else {
          drawRoundRect(ctx, avX, avY, avSz, avSz, 20, isZine ? "#E2D7C0" : "#E7E2D6", isZine ? "#C6BCA6" : "#D6D3C9", 1);
          ctx.fillStyle = paperDarkHex;
          ctx.font = makeFont(19, "bold");
          ctx.fillText(runnerNameRv.slice(0, 1), avX + 11, avY + 27);
        }

        ctx.fillStyle = isZine ? paperBodyHex : "#44403C";
        fitHandText(runnerNameRv, avX - 12, 88, 170, 22, 16, false, false, "right");
        if (!isZine) {
          ctx.fillStyle = paperDarkHex;
          fitHandText(runTitleRv, pPadX, 134, 440, 32, 22, true, false, "left");
        }

        ctx.fillStyle = paperDarkHex;
        ctx.font = makeFont(isZine ? 72 : 76, "bold", true);
        ctx.fillText(distRv, pPadX, isZine ? 188 : 224);
        const distWidthRv = ctx.measureText(distRv).width;
        ctx.fillStyle = paperAccentHex;
        ctx.font = makeFont(26, "bold", true);
        ctx.fillText(" km", pPadX + distWidthRv + 2, isZine ? 188 : 222);

        const compPctRv = Number(act.completion_pct || 0);
        const metaParts = [
          `配速 ${paceRv}/km`,
          hasRestRv ? `总耗时 ${elapStrRv}` : isRace ? `净成绩 ${durRv}` : `用时 ${durRv}`,
          ...(hrRv ? [hrRv] : []),
          ...(elevRv ? [elevRv] : []),
        ];
        ctx.fillStyle = isZine ? paperSubtleHex : "#57534E";
        fitHandText(metaParts.join("  ·  "), pPadX, isZine ? 236 : 268, pContentW, isZine ? 20 : 22, 14, false, false, "left");
        if (hasRestRv) {
          ctx.fillStyle = paperAccentHex;
          fitHandText(
            `总奔跑时长 ${movStrRv}  ·  打卡/休息 ${restStrRv}`,
            pPadX,
            isZine ? 264 : 296,
            pContentW,
            18,
            13,
            false,
            false,
            "left"
          );
        }
        if (showDailyPlan) {
          ctx.fillStyle = paperSubtleHex;
          fitHandText(
            isRace ? `目标 ${plan.target_time || "完赛"}` : `计划达成 ${compPctRv}%`,
            pPadX,
            hasRestRv ? (isZine ? 290 : 320) : (isZine ? 268 : 298),
            pContentW,
            16,
            13,
            false,
            false,
            "left"
          );
        }

        // Zone 2: Asymmetric Margin-Note Commentary
        const commX = isZine ? 210 : 128;
        const commW = W - pPadX - commX;
        const showCommRv =
          activeCommKey !== "none" &&
          (Boolean(customCommentary.trim()) || Boolean(d.punchy_commentary) || Boolean(d.canova_commentary) || Boolean(d.is_critique_hidden));
        const tagRv = String(d.highlight_tag || d.verdict_badge || "").trim();
        const eyebrowRv = `— ${isRace ? "Canova 完赛手记" : "Canova 随笔"}${tagRv ? ` · ${tagRv}` : ""}`;
        ctx.fillStyle = paperAccentHex;
        fitHandText(eyebrowRv, commX, 348, commW, isZine ? 18 : 20, 14, false, false, "left");

        const quoteRv = (customCommentary || d.punchy_commentary || d.canova_commentary || "").trim();
        if (showCommRv && quoteRv) {
          const isLongRv = quoteRv.length > 40;
          ctx.fillStyle = paperBodyHex;
          ctx.font = makeFont(isLongRv ? (isZine ? 21 : 24) : (isZine ? 24 : 28), "normal", false);
          drawWrappedText(ctx, `“${quoteRv}”`, commX, 392, commW, isLongRv ? 34 : 38, 3);
        } else if (showCommRv && d.is_critique_hidden) {
          ctx.fillStyle = paperSubtleHex;
          ctx.font = makeFont(22, "normal", false);
          ctx.fillText("教练随笔已设为隐私可见", commX, 396);
        } else {
          ctx.fillStyle = isZine ? paperSubtleHex : "#57534E";
          ctx.font = makeFont(isZine ? 22 : 24, "normal", false);
          ctx.fillText("“把每一次奔跑，写进日常纸页。”", commX, 398);
        }

        // Zone 3: Lower-Left Full-Color Zine Clipping (for Zine) OR Lower-Centered Watercolor Vignette (for Revival)
        const illImg = photoImg || revivalDefaultImg;
        const isRawUserPhoto = Boolean(photoImg) && !(isZine ? useZinePhoto && zinePhotoDataUrl : useRevivedPhoto && revivedPhotoDataUrl);
        if (isZine) {
          const boxX = 52;
          const boxY = 568;
          const boxW = 410;
          const boxH = 546;
          if (illImg) {
            if (!isRawUserPhoto) {
              const scale = Math.min(boxW / illImg.width, boxH / illImg.height);
              const drawW = Math.round(illImg.width * scale);
              const drawH = Math.round(illImg.height * scale);
              const drawX = boxX;
              const drawY = boxY + (boxH - drawH);
              ctx.drawImage(illImg, drawX, drawY, drawW, drawH);
              const fSz = 12;
              const topF = ctx.createLinearGradient(0, drawY, 0, drawY + fSz);
              topF.addColorStop(0, paperRgbaOne);
              topF.addColorStop(1, paperRgbaZero);
              ctx.fillStyle = topF;
              ctx.fillRect(drawX - 1, drawY - 1, drawW + 2, fSz + 1);
            } else {
              const scale = Math.max(boxW / illImg.width, boxH / illImg.height);
              const drawW = illImg.width * scale;
              const drawH = illImg.height * scale;
              const idealDrawX = boxX + boxW * 0.5 - drawW * photoFocusX;
              const idealDrawY = boxY + boxH * 0.28 - drawH * photoFocusY;
              const drawX = Math.min(boxX, Math.max(boxX + boxW - drawW, idealDrawX));
              const drawY = Math.min(boxY, Math.max(boxY + boxH - drawH, idealDrawY));
              ctx.save();
              ctx.beginPath();
              ctx.rect(boxX, boxY, boxW, boxH);
              ctx.clip();
              ctx.drawImage(illImg, drawX, drawY, drawW, drawH);
              ctx.restore();
            }
          }
          ctx.fillStyle = paperDarkHex;
          fitHandText(runTitleRv, boxX, 1152, 340, 23, 17, false, false, "left");
          ctx.fillStyle = paperSubtleHex;
          fitHandText(`ARCHIVE · ${dateDotStr} · ${distRv} KM · RISO PRINT · FRAG.`, boxX, 1184, 340, 11, 9, false, true, "left");

          // Zone 4 (lower-right open space): Compact QR + right-aligned colophon
          const qrSizeZ = 84;
          const qrXZ = W - pPadX - qrSizeZ;
          const qrYZ = 1018;
          drawRoundRect(ctx, qrXZ, qrYZ, qrSizeZ, qrSizeZ, 6, "#FBF8F0", "#C8BFA8", 1);
          if (qrImg) {
            ctx.drawImage(qrImg, qrXZ + 4, qrYZ + 4, qrSizeZ - 8, qrSizeZ - 8);
          }
          ctx.fillStyle = paperSubtleHex;
          fitHandText(
            `RUNNING ZINE · ${isRace ? "RACE ARCHIVE" : "DAILY LOG"}`,
            W - pPadX,
            1132,
            280,
            11,
            9,
            false,
            true,
            "right"
          );
          ctx.fillStyle = paperDarkHex;
          fitHandText(`万跑团 · ${runnerNameRv} 的跑步手记`, W - pPadX, 1164, 280, 18, 14, false, false, "right");
        } else {
          if (illImg) {
            if (!isRawUserPhoto) {
              const boxX = 66;
              const boxY = 488;
              const boxW = 618;
              const boxH = 546;
              const scale = Math.min(boxW / illImg.width, boxH / illImg.height);
              const drawW = Math.round(illImg.width * scale);
              const drawH = Math.round(illImg.height * scale);
              const drawX = boxX + Math.round((boxW - drawW) / 2);
              const drawY = boxY + Math.round((boxH - drawH) / 2);
              ctx.drawImage(illImg, drawX, drawY, drawW, drawH);

              const fSz = 26;
              const topF = ctx.createLinearGradient(0, drawY, 0, drawY + fSz);
              topF.addColorStop(0, paperRgbaOne);
              topF.addColorStop(1, paperRgbaZero);
              ctx.fillStyle = topF;
              ctx.fillRect(drawX - 2, drawY - 2, drawW + 4, fSz + 2);

              const botF = ctx.createLinearGradient(0, drawY + drawH - fSz, 0, drawY + drawH);
              botF.addColorStop(0, paperRgbaZero);
              botF.addColorStop(1, paperRgbaOne);
              ctx.fillStyle = botF;
              ctx.fillRect(drawX - 2, drawY + drawH - fSz, drawW + 4, fSz + 2);

              const leftF = ctx.createLinearGradient(drawX, 0, drawX + fSz, 0);
              leftF.addColorStop(0, paperRgbaOne);
              leftF.addColorStop(1, paperRgbaZero);
              ctx.fillStyle = leftF;
              ctx.fillRect(drawX - 2, drawY - 2, fSz + 2, drawH + 4);

              const rightF = ctx.createLinearGradient(drawX + drawW - fSz, 0, drawX + drawW, 0);
              rightF.addColorStop(0, paperRgbaZero);
              rightF.addColorStop(1, paperRgbaOne);
              ctx.fillStyle = rightF;
              ctx.fillRect(drawX + drawW - fSz, drawY - 2, fSz + 2, drawH + 4);
            } else {
              const cx = 375;
              const cy = 761;
              const rx = 250;
              const ry = 224;
              ctx.save();
              ctx.beginPath();
              for (let s = 0; s <= 64; s++) {
                const th = (s / 64) * Math.PI * 2;
                const wobble = 1 + 0.055 * Math.sin(5 * th + 0.5) + 0.038 * Math.cos(9 * th - 1.1) + 0.02 * Math.sin(13 * th);
                const px = cx + Math.cos(th) * rx * wobble;
                const py = cy + Math.sin(th) * ry * wobble;
                if (s === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
              }
              ctx.closePath();
              ctx.clip();

              const pBoxX = 88;
              const pBoxY = 508;
              const pBoxW = 574;
              const pBoxH = 506;
              const scale = Math.max(pBoxW / illImg.width, pBoxH / illImg.height);
              const drawW = illImg.width * scale;
              const drawH = illImg.height * scale;
              const idealDrawX = pBoxX + pBoxW * 0.5 - drawW * photoFocusX;
              const idealDrawY = pBoxY + pBoxH * 0.28 - drawH * photoFocusY;
              const drawX = Math.min(pBoxX, Math.max(pBoxX + pBoxW - drawW, idealDrawX));
              const drawY = Math.min(pBoxY, Math.max(pBoxY + pBoxH - drawH, idealDrawY));
              ctx.drawImage(illImg, drawX, drawY, drawW, drawH);

              const vigGrad = ctx.createRadialGradient(cx, cy, Math.min(rx, ry) * 0.62, cx, cy, Math.max(rx, ry) * 1.04);
              vigGrad.addColorStop(0, paperRgbaZero);
              vigGrad.addColorStop(1, "rgba(247,246,240,0.88)");
              ctx.fillStyle = vigGrad;
              ctx.fillRect(66, 488, 618, 546);
              ctx.restore();
            }
          }

          ctx.fillStyle = paperSubtleHex;
          ctx.font = makeFont(16, "normal", true);
          ctx.textAlign = "center";
          ctx.fillText(`FIELD NOTE  /  ${dateDotStr}  ·  ${distRv} KM`, W / 2, 1060);
          ctx.textAlign = "left";

          ctx.fillStyle = "rgba(28, 25, 23, 0.10)";
          ctx.fillRect(pPadX, 1094, pContentW, 1);

          const qrSizeRv = 82;
          const qrX = W - pPadX - qrSizeRv;
          const qrY = 1114;
          const leftMaxRv = qrX - pPadX - 18;

          ctx.fillStyle = paperSubtleHex;
          fitHandText(`RUNNING JOURNAL · ${isRace ? "RACE ARCHIVE" : "DAILY LOG"}`, pPadX, 1138, leftMaxRv, 16, 13, false, true, "left");
          ctx.fillStyle = "#44403C";
          fitHandText(`万跑团 · ${runnerNameRv} 的跑步手记`, pPadX, 1176, leftMaxRv, 23, 17, false, false, "left");

          drawRoundRect(ctx, qrX, qrY, qrSizeRv, qrSizeRv, 10, "#FFFFFF", "#DED9CE", 1);
          if (qrImg) {
            ctx.drawImage(qrImg, qrX + 4, qrY + 4, qrSizeRv - 8, qrSizeRv - 8);
          }
        }

        setPosterDataUrl(canvas.toDataURL("image/jpeg", 0.92));
        return;
      }

      const isNeon = true;
      const isPaper = false;
      const accentColor = isRace ? "#FACC15" : "#D4FF00";
      const secAccent = "#38BDF8";

      // Canvas Background & Outer Poster Frame (Cyber Black-Gold Neon)
      ctx.fillStyle = "#05060A";
      ctx.fillRect(0, 0, W, H);
      drawRoundRect(ctx, 18, 18, W - 36, H - 36, 26, "#090B12", "rgba(212,255,0,0.28)", 1.5);

      const padX = 38;
      const contentW = W - padX * 2;
      const showCommCard = activeCommKey !== "none" && (Boolean(customCommentary.trim()) || Boolean(d.punchy_commentary) || Boolean(d.canova_commentary) || Boolean(d.is_critique_hidden));

      // Section 1: Compact Header (Runner + Date + Mode Pill)
      const headerY = 42;
      const avSize = 52;
      if (avatarImg) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(padX + avSize / 2, headerY + avSize / 2, avSize / 2, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(avatarImg, padX, headerY, avSize, avSize);
        ctx.restore();
      } else {
        drawRoundRect(ctx, padX, headerY, avSize, avSize, 26, accentColor);
        ctx.font = makeFont(24, "bold");
        ctx.fillStyle = "#090B12";
        ctx.fillText(String(usr.display_name || "跑").slice(0, 1), padX + 14, headerY + 35);
      }

      const runnerName = String(usr.display_name || "跑者").slice(0, 12);
      ctx.font = makeFont(24, "bold");
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(runnerName, padX + 66, headerY + 24);

      ctx.font = makeFont(15, "normal");
      ctx.fillStyle = "#9CA3AF";
      ctx.fillText(isRace ? "万跑团 · 完赛战报" : "万跑团 · 运动海报", padX + 66, headerY + 46);

      const dateStr = String(act.date || plan.date || "").replace(/-/g, ".");
      ctx.font = makeFont(19, "bold", true);
      const dateW = ctx.measureText(dateStr).width;
      ctx.fillStyle = accentColor;
      ctx.fillText(dateStr, padX + contentW - dateW, headerY + 24);

      const modeTag = isRace ? "RACE DAY" : "DAILY RUN";
      ctx.font = makeFont(12, "bold", true);
      const tagW = ctx.measureText(modeTag).width;
      ctx.fillStyle = "rgba(255,255,255,0.48)";
      ctx.fillText(modeTag, padX + contentW - tagW, headerY + 44);

      // Layout geometry budgets cleanly to H = 1260
      const footerH = 112;
      const footerY = H - 34 - footerH;
      const commH = showCommCard ? 168 : 0;
      const commGap = showCommCard ? 16 : 0;
      const commY = footerY - commGap - commH;
      const planPillH = showDailyPlan ? 48 : 0;
      const planPillGap = showDailyPlan ? 12 : 0;

      // For neon, giant metrics sit cleanly over the bottom gradient of the hero photo!
      const heroY = headerY + 68;
      const belowMetricsH = 78;
      const belowMetricsGap = 14;
      const heroBottomLimit = (showCommCard ? commY : footerY - 14) - belowMetricsH - belowMetricsGap - planPillH - planPillGap;
      const heroH = Math.max(430, heroBottomLimit - heroY);

      // Section 2: Hero Photo + Smart Face Centering + Overlay
      const heroRadius = 22;
      ctx.save();
      drawRoundRect(
        ctx,
        padX,
        heroY,
        contentW,
        heroH,
        heroRadius,
        isPaper ? "#F3F4F6" : "#111827"
      );
      ctx.clip();

      if (photoImg) {
        const scale = Math.max(contentW / photoImg.width, heroH / photoImg.height);
        const drawW = photoImg.width * scale;
        const drawH = photoImg.height * scale;
        const targetBoxX = 0.48;
        const targetBoxY = 0.28;
        const idealDrawX = padX + contentW * targetBoxX - drawW * photoFocusX;
        const idealDrawY = heroY + heroH * targetBoxY - drawH * photoFocusY;
        const drawX = Math.min(padX, Math.max(padX + contentW - drawW, idealDrawX));
        const drawY = Math.min(heroY, Math.max(heroY + heroH - drawH, idealDrawY));
        ctx.drawImage(photoImg, drawX, drawY, drawW, drawH);

        const topVig = ctx.createLinearGradient(0, heroY, 0, heroY + 95);
        topVig.addColorStop(0, "rgba(6,8,12,0.45)");
        topVig.addColorStop(1, "rgba(6,8,12,0)");
        ctx.fillStyle = topVig;
        ctx.fillRect(padX, heroY, contentW, 95);

        const botVigH = isPaper ? 130 : 250;
        const botVig = ctx.createLinearGradient(0, heroY + heroH - botVigH, 0, heroY + heroH);
        botVig.addColorStop(0, "rgba(6,8,12,0)");
        botVig.addColorStop(0.55, isPaper ? "rgba(6,8,12,0.35)" : "rgba(6,8,12,0.68)");
        botVig.addColorStop(1, isPaper ? "rgba(6,8,12,0.62)" : "rgba(6,8,12,0.92)");
        ctx.fillStyle = botVig;
        ctx.fillRect(padX, heroY + heroH - botVigH, contentW, botVigH);
      } else {
        const heroGrad = ctx.createLinearGradient(padX, heroY, padX + contentW, heroY + heroH);
        if (isPaper) {
          heroGrad.addColorStop(0, isRace ? "#FEF3C7" : "#FFF7ED");
          heroGrad.addColorStop(0.55, "#F8FAFC");
          heroGrad.addColorStop(1, "#EFF6FF");
        } else if (isNeon) {
          heroGrad.addColorStop(0, "#0E1726");
          heroGrad.addColorStop(0.5, "#090D16");
          heroGrad.addColorStop(1, "#161B26");
        } else {
          heroGrad.addColorStop(0, isRace ? "#271E12" : "#182235");
          heroGrad.addColorStop(0.55, "#0F1420");
          heroGrad.addColorStop(1, "#1C1326");
        }
        ctx.fillStyle = heroGrad;
        ctx.fillRect(padX, heroY, contentW, heroH);
      }

      // Top-Left Run Title Pill
      const isHeroLightBg = isPaper && !photoImg;
      const pillText = `${isRace ? "🏅" : "🏃"} ${String(act.name || "户外跑步").slice(0, 16)}`;
      ctx.font = makeFont(15, "bold");
      const pillW = Math.min(contentW - 220, Math.ceil(ctx.measureText(pillText).width + 32));
      drawRoundRect(
        ctx,
        padX + 16,
        heroY + 16,
        pillW,
        34,
        17,
        isHeroLightBg ? "rgba(255,255,255,0.94)" : "rgba(10,12,18,0.62)",
        isHeroLightBg ? "rgba(15,23,42,0.12)" : "rgba(255,255,255,0.18)",
        1
      );
      ctx.fillStyle = isHeroLightBg ? "#111827" : "#FFFFFF";
      ctx.fillText(pillText, padX + 30, heroY + 39);

      // GPS Route Overlay (hidden when overlayMode === "none" or "elevation")
      if (overlayMode === "both" || overlayMode === "map") {
        const withHud = trackPosition === "corner";
        const boxW = withHud ? 180 : contentW - 210;
        const boxH = withHud ? 162 : Math.min(250, heroH * 0.42);
        const boxX = withHud ? padX + contentW - boxW - 16 : padX + 105;
        const boxY = withHud ? heroY + 16 : heroY + (heroH - boxH) * 0.42;

        if (withHud) {
          drawRoundRect(
            ctx,
            boxX,
            boxY,
            boxW,
            boxH,
            16,
            isHeroLightBg ? "rgba(255,255,255,0.92)" : "rgba(8,10,16,0.60)",
            isNeon ? "rgba(212,255,0,0.45)" : "rgba(252,76,2,0.42)",
            1.2
          );
          ctx.font = makeFont(13, "bold");
          ctx.fillStyle = isHeroLightBg ? "#C23800" : accentColor;
          ctx.fillText("GPS 轨迹", boxX + 14, boxY + 22);
        }

        const padL = withHud ? 16 : 24;
        const padT = withHud ? 32 : 20;
        const plotW = boxW - padL * 2;
        const plotH = boxH - padT - 16;
        const rawPoints: Array<{ lat: number; lng: number }> = trk.points || [];
        let pts: Array<{ x: number; y: number }> = [];

        if (rawPoints.length >= 2) {
          const lats = rawPoints.map((p) => p.lat);
          const lngs = rawPoints.map((p) => p.lng);
          const minLat = Math.min(...lats);
          const maxLat = Math.max(...lats);
          const minLng = Math.min(...lngs);
          const maxLng = Math.max(...lngs);
          const cosLat = Math.max(0.4, Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180));
          const spanLat = Math.max(0.0005, maxLat - minLat);
          const spanLng = Math.max(0.0005, (maxLng - minLng) * cosLat);
          const scale = Math.min(plotW / spanLng, plotH / spanLat);
          const offsetX = boxX + padL + (plotW - spanLng * scale) / 2;
          const offsetY = boxY + padT + (plotH - spanLat * scale) / 2;
          pts = rawPoints.map((p) => ({
            x: offsetX + (p.lng - minLng) * cosLat * scale,
            y: offsetY + (maxLat - p.lat) * scale,
          }));
        } else {
          const cx = boxX + padL + plotW / 2;
          const cy = boxY + padT + plotH / 2;
          for (let i = 0; i <= 48; i++) {
            const ang = (i / 48) * Math.PI * 2;
            pts.push({ x: cx + Math.cos(ang) * plotW * 0.42, y: cy + Math.sin(ang) * plotH * 0.36 });
          }
        }

        if (pts.length >= 2) {
          ctx.save();
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.beginPath();
          pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
          ctx.lineWidth = withHud ? 7 : 11;
          ctx.strokeStyle = isNeon ? "rgba(212,255,0,0.22)" : "rgba(252,76,2,0.28)";
          ctx.stroke();

          ctx.lineWidth = withHud ? 3.5 : 5.5;
          ctx.strokeStyle = isNeon ? "#D4FF00" : "#FC4C02";
          ctx.stroke();

          ctx.lineWidth = withHud ? 1.2 : 2;
          ctx.strokeStyle = "#FFFFFF";
          ctx.stroke();

          const sPt = pts[0];
          const ePt = pts[pts.length - 1];
          ctx.beginPath();
          ctx.arc(sPt.x, sPt.y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = "#10B981";
          ctx.fill();
          ctx.beginPath();
          ctx.arc(ePt.x, ePt.y, 5, 0, Math.PI * 2);
          ctx.fillStyle = isNeon ? "#D4FF00" : "#FC4C02";
          ctx.fill();
          ctx.restore();
        }
      }

      // Elevation Profile at Hero bottom (if elevation enabled & available)
      const hasBottomElev = (overlayMode === "both" || overlayMode === "elevation") && (trk.elevation_profile || []).length >= 2;
      if (hasBottomElev) {
        const elevList: Array<{ dist_km: number; elevation_m: number }> = trk.elevation_profile;
        const elevBoxH = isPaper ? 92 : 98;
        const boxX = padX + 12;
        const boxY = heroY + heroH - elevBoxH - 6;
        const boxW = contentW - 24;

        const elevs = elevList.map((e) => e.elevation_m);
        const minE = Math.min(...elevs);
        const maxE = Math.max(...elevs);
        const diffE = Math.max(8, maxE - minE);
        const totalDist = Math.max(0.1, elevList[elevList.length - 1].dist_km || 1);

        ctx.font = makeFont(13, "bold");
        ctx.fillStyle = isHeroLightBg ? "#0369A1" : secAccent;
        ctx.fillText(
          `⛰️ 海拔爬升 +${Math.round(Number(act.elevation_gain_meters || 0))}m`,
          boxX + 12,
          boxY + 18
        );

        const chartL = boxX + 12;
        const chartR = boxX + boxW - 12;
        const chartT = boxY + 26;
        const chartB = boxY + elevBoxH - 12;
        const chartW = chartR - chartL;
        const chartH = chartB - chartT;

        const pts = elevList.map((item, idx) => ({
          x: chartL + (totalDist > 0 ? item.dist_km / totalDist : idx / (elevList.length - 1)) * chartW,
          y: chartB - ((item.elevation_m - minE) / diffE) * chartH,
        }));

        ctx.beginPath();
        ctx.moveTo(pts[0].x, chartB);
        pts.forEach((p) => ctx.lineTo(p.x, p.y));
        ctx.lineTo(pts[pts.length - 1].x, chartB);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, chartT, 0, chartB);
        grad.addColorStop(0, isHeroLightBg ? "rgba(2,132,199,0.28)" : "rgba(56,189,248,0.40)");
        grad.addColorStop(1, "rgba(56,189,248,0.03)");
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.beginPath();
        pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = isHeroLightBg ? "#0284C7" : secAccent;
        ctx.stroke();
      }

      // Telemetry Pace x HR HUD Overlay (overlayMode === "telemetry", kept in lower photo area)
      const wt = d.workout_telemetry || {};
      const fmtPauseCn = (secVal: number) => {
        const s = Math.max(0, Math.round(secVal || 0));
        return s >= 60 ? `${Math.floor(s / 60)}分${String(s % 60).padStart(2, "0")}秒` : `${s}s`;
      };
      const ivFocusText = wt.is_interval
        ? `${wt.short_tag || "⚡ 间歇主课"} · 真配速 ${wt.work_pace_str}/km${
            Number(wt.total_pause_sec || 0) >= 40
              ? ` · 停表 ${fmtPauseCn(wt.total_pause_sec)}`
              : Number(wt.fade_sec || 0) < 0
              ? ` · 负劈 ${wt.fade_sec}s`
              : Number(wt.pace_delta_sec || 0) >= 8
              ? ` · 比均速快 ${wt.pace_delta_sec}"`
              : ""
          }`
        : "";
      const showIvPill = overlayMode === "telemetry" && Boolean(ivFocusText);

      if (overlayMode === "telemetry") {
        const hudBoxX = padX + 14;
        const hudBoxW = contentW - 28;
        const hudBoxH = isPaper ? 236 : 240;
        const hudBoxY = isPaper
          ? heroY + heroH - hudBoxH - 10
          : heroY + heroH - (showIvPill ? 174 : 138) - hudBoxH;

        const glassBg = isHeroLightBg ? "rgba(255, 255, 255, 0.90)" : "rgba(8, 12, 22, 0.78)";
        const glassBd = isHeroLightBg ? "rgba(252, 76, 2, 0.34)" : "rgba(255, 255, 255, 0.18)";
        const textPri = isHeroLightBg ? "#0F172A" : "#FFFFFF";
        const textMut = isHeroLightBg ? "#64748B" : "#CBD5E1";
        const paceColor = isHeroLightBg ? "#0D9488" : "#2DD4BF";
        const hrColor = isHeroLightBg ? "#E11D48" : "#F43F5E";
        const pauseColor = isHeroLightBg ? "#0369A1" : "#38BDF8";
        const pauseBg = isHeroLightBg ? "rgba(2, 132, 199, 0.13)" : "rgba(56, 189, 248, 0.20)";
        const accentGold = isHeroLightBg ? "#C2410C" : "#FFD166";

        drawRoundRect(ctx, hudBoxX, hudBoxY, hudBoxW, hudBoxH, 18, glassBg, glassBd, 1.4);

        const inX = hudBoxX + 14;
        const inW = hudBoxW - 28;
        const isIv = Boolean(wt.is_interval);
        const bars: any[] = Array.isArray(wt.bars) ? wt.bars : [];
        const curvePts: any[] = Array.isArray(wt.curve_points) ? wt.curve_points : [];
        const pauseBands: any[] = Array.isArray(wt.pause_bands) ? wt.pause_bands : [];

        const paceValStr = String(wt.overall_pace_str || act.avg_pace_str || "—");
        const hudTitle = isIv
          ? `${wt.short_tag || "⚡ 间歇主课"} · 真配速 ${wt.work_pace_str}/km`
          : wt.short_tag
          ? `${wt.short_tag} · 均速 ${paceValStr}/km`
          : `📊 分段配速 × 心率 (${Number(act.distance_km || 0).toFixed(2)}km)`;
        ctx.font = makeFont(13, "bold");
        ctx.fillStyle = textPri;
        ctx.fillText(hudTitle, inX, hudBoxY + 23);

        ctx.font = makeFont(11, "bold");
        ctx.fillStyle = textMut;
        const hrLbl = "心率";
        const hrLblW = ctx.measureText(hrLbl).width;
        ctx.fillText(hrLbl, inX + inW - hrLblW, hudBoxY + 22);
        drawRoundRect(ctx, inX + inW - hrLblW - 13, hudBoxY + 13, 9, 9, 2, hrColor);

        const pLbl = "配速";
        const pLblW = ctx.measureText(pLbl).width;
        const pLblX = inX + inW - hrLblW - 24 - pLblW;
        ctx.fillText(pLbl, pLblX, hudBoxY + 22);
        drawRoundRect(ctx, pLblX - 13, hudBoxY + 13, 9, 9, 2, paceColor);

        const topChartY = hudBoxY + 32;
        const availH = hudBoxH - 42;
        const barZoneH = Math.round(availH * 0.42);
        const waveZoneY = topChartY + barZoneH + 10;
        const waveZoneH = hudBoxY + hudBoxH - 10 - waveZoneY;

        if (bars.length >= 2) {
          const validSecs = bars.map((b) => Number(b.pace_sec || 0)).filter((v) => v > 0);
          const minP = Math.min(...validSecs);
          const maxP = Math.max(...validSecs);
          const spanP = Math.max(8, maxP - minP);
          const hasPauseBadges = bars.length <= 6 && bars.some((b) => b.pause_after_label);
          const baseY = topChartY + barZoneH - 16;
          const maxBH = Math.max(30, baseY - (topChartY + 20));
          const nBars = bars.length;
          const gapW = hasPauseBadges ? Math.min(68, Math.max(38, inW * 0.12)) : Math.max(8, Math.min(20, (inW * 0.24) / Math.max(1, nBars - 1)));
          const barW = (inW - gapW * (nBars - 1)) / nBars;

          const trendPts: Array<{ x: number; y: number }> = [];
          bars.forEach((b, idx) => {
            const bx = inX + idx * (barW + gapW);
            const pVal = Number(b.pace_sec || maxP);
            const ratio = Math.max(0.42, Math.min(0.95, 0.48 + ((maxP - pVal) / spanP) * 0.44));
            const bh = maxBH * ratio;
            const by = baseY - bh;
            const bCx = bx + barW / 2;
            trendPts.push({ x: bCx, y: by });

            const gBar = ctx.createLinearGradient(0, by, 0, baseY);
            if (b.is_fastest) {
              gBar.addColorStop(0, isHeroLightBg ? "#FC4C02" : "#FFD166");
              gBar.addColorStop(1, isHeroLightBg ? "#C2410C" : "#FC4C02");
            } else {
              gBar.addColorStop(0, "#FF7838");
              gBar.addColorStop(1, isHeroLightBg ? "#EA580C" : "rgba(154,42,0,0.88)");
            }
            ctx.beginPath();
            ctx.roundRect(bx, by, barW, bh, 6);
            ctx.fillStyle = gBar;
            ctx.fill();
            if (b.is_fastest) {
              ctx.lineWidth = 1.2;
              ctx.strokeStyle = accentGold;
              ctx.stroke();
            }

            ctx.font = makeFont(nBars >= 8 ? 11 : 13, "bold", true);
            ctx.fillStyle = b.is_fastest ? accentGold : textPri;
            const pTxt = String(b.pace_str || "—");
            ctx.fillText(pTxt, bCx - ctx.measureText(pTxt).width / 2, by - 5);

            ctx.font = makeFont(nBars >= 9 ? 10 : 11, "bold");
            ctx.fillStyle = textMut;
            const lTxt = String(b.label || `${idx + 1}`);
            ctx.fillText(lTxt, bCx - ctx.measureText(lTxt).width / 2, baseY + 13);

            if (hasPauseBadges && idx < nBars - 1 && b.pause_after_label) {
              const pxCenter = bx + barW + gapW / 2;
              const pw = Math.min(gapW - 4, 66);
              const ph = b.hr_after_pause ? 30 : 20;
              const py = baseY - ph - 4;
              drawRoundRect(ctx, pxCenter - pw / 2, py, pw, ph, 6, pauseBg, pauseColor, 0.9);
              ctx.fillStyle = pauseColor;
              ctx.font = makeFont(10, "bold");
              const psLbl = String(b.pause_after_label);
              ctx.fillText(psLbl, pxCenter - ctx.measureText(psLbl).width / 2, py + 13);
              if (b.hr_after_pause) {
                ctx.font = makeFont(9, "bold");
                const hrSub = `↓${b.hr_after_pause}`;
                ctx.fillText(hrSub, pxCenter - ctx.measureText(hrSub).width / 2, py + 26);
              }
            }
          });

          if (isIv && trendPts.length >= 4) {
            ctx.save();
            ctx.strokeStyle = "#34D399";
            ctx.lineWidth = 1.8;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            trendPts.forEach((pt, i) => {
              const ty = Math.max(topChartY + 6, pt.y - 18);
              if (i === 0) ctx.moveTo(pt.x, ty);
              else ctx.lineTo(pt.x, ty);
            });
            ctx.stroke();
            ctx.restore();
          }
        }

        ctx.fillStyle = isHeroLightBg ? "rgba(15,23,42,0.08)" : "rgba(255,255,255,0.10)";
        ctx.fillRect(inX, waveZoneY - 4, inW, 1);

        if (curvePts.length >= 4) {
          const cy0 = waveZoneY + 18;
          const cy1 = waveZoneY + waveZoneH - 16;
          const chH = Math.max(36, cy1 - cy0);
          const maxKm = Math.max(0.5, Number(curvePts[curvePts.length - 1]?.d || act.distance_km || 1));

          ctx.strokeStyle = isHeroLightBg ? "rgba(15,23,42,0.07)" : "rgba(255,255,255,0.08)";
          ctx.lineWidth = 1;
          [0.3, 0.7].forEach((fr) => {
            const gy = cy0 + chH * fr;
            ctx.beginPath();
            ctx.moveTo(inX, gy);
            ctx.lineTo(inX + inW, gy);
            ctx.stroke();
          });

          pauseBands.forEach((pb) => {
            const bx = inX + Math.min(1, Math.max(0, Number(pb.d || 0) / maxKm)) * inW;
            const bw = 15;
            drawRoundRect(ctx, bx - bw / 2, cy0, bw, chH, 3, pauseBg, pauseColor, 0.8);
            ctx.fillStyle = pauseColor;
            ctx.font = makeFont(9.5, "bold");
            const pl = String(pb.label || `${pb.sec}s`);
            ctx.fillText(pl, bx - ctx.measureText(pl).width / 2, cy0 - 3);
          });

          const spds: number[] = [];
          const hrs: number[] = [];
          curvePts.forEach((pt) => {
            if (pt.p && Number(pt.p) > 0) spds.push(3600.0 / Number(pt.p));
            if (pt.h && Number(pt.h) > 0) hrs.push(Number(pt.h));
          });
          const minS = spds.length ? Math.min(...spds) * 0.90 : 8.0;
          const maxS = spds.length ? Math.max(...spds) * 1.06 : 16.0;
          const spanS = Math.max(2.0, maxS - minS);
          const minH = hrs.length ? Math.min(...hrs) - 8 : 110;
          const maxH = hrs.length ? Math.max(...hrs) + 6 : 185;
          const spanH = Math.max(20, maxH - minH);

          const spdXY: Array<{ x: number; y: number }> = [];
          const hrXY: Array<{ x: number; y: number }> = [];
          curvePts.forEach((pt) => {
            const x = inX + Math.min(1, Math.max(0, Number(pt.d || 0) / maxKm)) * inW;
            if (pt.p && Number(pt.p) > 0) {
              const s = 3600.0 / Number(pt.p);
              spdXY.push({ x, y: cy1 - Math.min(1, Math.max(0, (s - minS) / spanS)) * (chH * 0.90) });
            }
            if (pt.h && Number(pt.h) > 0) {
              hrXY.push({ x, y: cy1 - Math.min(1, Math.max(0, (Number(pt.h) - minH) / spanH)) * (chH * 0.92) });
            }
          });

          if (spdXY.length >= 2) {
            const areaGrad = ctx.createLinearGradient(0, cy0, 0, cy1);
            areaGrad.addColorStop(0, isHeroLightBg ? "rgba(20,184,166,0.24)" : "rgba(45,212,191,0.32)");
            areaGrad.addColorStop(1, isHeroLightBg ? "rgba(20,184,166,0.02)" : "rgba(45,212,191,0.02)");
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(spdXY[0].x, cy1);
            spdXY.forEach((p) => ctx.lineTo(p.x, p.y));
            ctx.lineTo(spdXY[spdXY.length - 1].x, cy1);
            ctx.closePath();
            ctx.fillStyle = areaGrad;
            ctx.fill();

            ctx.beginPath();
            spdXY.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            ctx.lineWidth = 2.6;
            ctx.strokeStyle = paceColor;
            ctx.stroke();
            ctx.restore();
          }

          if (hrXY.length >= 2) {
            ctx.save();
            ctx.beginPath();
            hrXY.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            ctx.lineWidth = 2.4;
            ctx.strokeStyle = hrColor;
            ctx.stroke();
            ctx.restore();
          }

          ctx.fillStyle = textMut;
          ctx.font = makeFont(10, "bold", true);
          ctx.fillText("0k", inX, cy1 + 12);
          const mTxt = `${(maxKm / 2).toFixed(1)}k`;
          ctx.fillText(mTxt, inX + (inW - ctx.measureText(mTxt).width) / 2, cy1 + 12);
          const eTxt = `${maxKm.toFixed(1)}k`;
          ctx.fillText(eTxt, inX + inW - ctx.measureText(eTxt).width, cy1 + 12);
        }
      }

      // Magazine & Neon styles stamp Giant Distance + Prominent Pace right on the Hero lower vignette
      const distStr = Number(act.distance_km || 0).toFixed(2);
      const paceStr = String(act.avg_pace_str || "—");
      const durStr = String(act.duration_str || "00:00");
      const cardRestSec = Number(
        act.rest_time_seconds ??
          Math.max(0, Number(act.elapsed_time_seconds || 0) - Number(act.moving_time_seconds || 0))
      );
      const hasRestCard = cardRestSec >= 60;
      const cardMovStr = String(act.moving_time_str || durStr);
      const cardElapStr = String(act.elapsed_time_str || cardMovStr);
      const cardRestStr = String(act.rest_time_str || "00:00");
      const hrVal = act.average_heartrate ? `${act.average_heartrate} bpm` : "";
      const elevVal = Number(act.elevation_gain_meters || 0) > 0 ? `+${Math.round(Number(act.elevation_gain_meters))}m` : "";

      if (!isPaper) {
        const stampY = hasBottomElev ? heroY + heroH - 122 : heroY + heroH - 28;
        if (showIvPill) {
          ctx.font = makeFont(13, "bold");
          const ivPw = Math.min(contentW - 44, Math.ceil(ctx.measureText(ivFocusText).width + 26));
          drawRoundRect(
            ctx,
            padX + 22,
            stampY - 124,
            ivPw,
            28,
            14,
            "rgba(252,76,2,0.24)",
            "rgba(255,148,87,0.65)",
            1
          );
          ctx.fillStyle = "#FFD166";
          ctx.fillText(ivFocusText, padX + 34, stampY - 105);
        }
        ctx.font = makeFont(98, "900", true);
        ctx.fillStyle = accentColor;
        ctx.fillText(distStr, padX + 22, stampY);
        const distW = ctx.measureText(distStr).width;

        ctx.font = makeFont(26, "900", true);
        ctx.fillStyle = "#FFFFFF";
        ctx.fillText("KM", padX + 32 + distW, stampY - 4);

        // Prominent Pace Spotlight to the right of Distance
        const rightPaceX = padX + contentW - 22;
        ctx.font = makeFont(34, "900", true);
        const paceLabel = `${paceStr}`;
        const paceW = ctx.measureText(paceLabel).width;
        ctx.font = makeFont(18, "bold", true);
        const unitW = ctx.measureText(" /km").width;
        ctx.fillStyle = "#FFFFFF";
        ctx.font = makeFont(34, "900", true);
        ctx.fillText(paceLabel, rightPaceX - paceW - unitW, stampY - 6);
        ctx.font = makeFont(18, "bold", true);
        ctx.fillStyle = "rgba(255,255,255,0.75)";
        ctx.fillText(" /km", rightPaceX - unitW, stampY - 6);

        ctx.font = makeFont(14, "normal");
        const paceCap = isRace ? "完赛配速" : "平均配速";
        const paceCapW = ctx.measureText(paceCap).width;
        ctx.fillStyle = "rgba(255,255,255,0.62)";
        ctx.fillText(paceCap, rightPaceX - paceCapW, stampY - 46);
      }

      ctx.restore();
      // Hero crisp frame stroke
      drawRoundRect(
        ctx,
        padX,
        heroY,
        contentW,
        heroH,
        heroRadius,
        undefined,
        "rgba(212,255,0,0.45)",
        1.5
      );

      // Neon HUD corner brackets
      if (isNeon) {
        ctx.save();
        ctx.strokeStyle = "#D4FF00";
        ctx.lineWidth = 3;
        const bLen = 20;
        // Top-left
        ctx.beginPath();
        ctx.moveTo(padX, heroY + bLen);
        ctx.lineTo(padX, heroY);
        ctx.lineTo(padX + bLen, heroY);
        // Bottom-right
        ctx.moveTo(padX + contentW - bLen, heroY + heroH);
        ctx.lineTo(padX + contentW, heroY + heroH);
        ctx.lineTo(padX + contentW, heroY + heroH - bLen);
        ctx.stroke();
        ctx.restore();
      }

      const drawFittedText = (
        text: string,
        x: number,
        y: number,
        maxWidth: number,
        maxFont: number,
        minFont = 12,
        bold = false,
        isNumeric = false
      ) => {
        const clean = String(text || "").trim();
        if (!clean || maxWidth <= 10) return;
        let sz = maxFont;
        while (sz > minFont) {
          ctx.font = makeFont(sz, bold ? "bold" : "normal", isNumeric);
          if (ctx.measureText(clean).width <= maxWidth) break;
          sz -= 1;
        }
        ctx.font = makeFont(sz, bold ? "bold" : "normal", isNumeric);
        if (ctx.measureText(clean).width <= maxWidth) {
          ctx.fillText(clean, x, y);
          return;
        }
        const chars = Array.from(clean);
        let out = "";
        for (let i = 0; i < chars.length; i++) {
          if (ctx.measureText(out + chars[i] + "…").width > maxWidth) break;
          out += chars[i];
        }
        ctx.fillText((out || chars[0] || "") + "…", x, y);
      };

      // Section 3: Editorial Metrics Strip (below Hero)
      const metricsY = heroY + heroH + belowMetricsGap;
      if (isPaper) {
        // Polaroid / Minimal: Giant 84px Distance + 30px Pace + Duration + HR/Climb on crisp surface
        ctx.font = makeFont(84, "900", true);
        ctx.fillStyle = "#111827";
        ctx.fillText(distStr, padX + 4, metricsY + 78);
        const dW = ctx.measureText(distStr).width;
        ctx.font = makeFont(22, "bold", true);
        ctx.fillStyle = accentColor;
        ctx.fillText("KM", padX + 12 + dW, metricsY + 74);

        // Right-aligned Pace spotlight
        const rEdge = padX + contentW - 4;
        ctx.font = makeFont(30, "900", true);
        const pW = ctx.measureText(`${paceStr}/km`).width;
        ctx.fillStyle = "#111827";
        ctx.fillText(`${paceStr}/km`, rEdge - pW, metricsY + 58);
        ctx.font = makeFont(14, "bold");
        const pCap = isRace ? "完赛平均配速" : "平均配速";
        ctx.fillStyle = "#6B7280";
        ctx.fillText(pCap, rEdge - ctx.measureText(pCap).width, metricsY + 80);

        // Clean hairline + Secondary metrics row
        ctx.fillStyle = "#E5E7EB";
        ctx.fillRect(padX + 4, metricsY + 100, contentW - 8, 1.5);

        const items = [
          ...(hasRestCard
            ? [
                { k: "⏱️ 总消耗时长", v: cardElapStr },
                { k: "🏃 总奔跑时长", v: cardMovStr },
                { k: "⏸️ 打卡/休息", v: cardRestStr },
              ]
            : [{ k: isRace ? "完赛用时" : "运动用时", v: durStr }]),
          ...(elevVal ? [{ k: "累计爬升", v: elevVal }] : []),
          ...(hrVal ? [{ k: "平均心率", v: hrVal }] : []),
          ...(act.trimp ? [{ k: "训练负荷", v: `TRIMP ${Math.round(Number(act.trimp))}` }] : []),
        ].slice(0, 4);
        const slotW = (contentW - 8) / Math.max(1, items.length);
        items.forEach((it, idx) => {
          const sx = padX + 4 + idx * slotW;
          ctx.font = makeFont(13, "normal");
          ctx.fillStyle = "#6B7280";
          ctx.fillText(it.k, sx, metricsY + 124);
          ctx.font = makeFont(20, "bold", true);
          ctx.fillStyle = "#111827";
          ctx.fillText(it.v, sx, metricsY + 150);
        });
      } else {
        // Magazine / Neon: sleek single compact strip for secondary telemetry (duration, HR, climb, TRIMP)
        drawRoundRect(
          ctx,
          padX,
          metricsY,
          contentW,
          belowMetricsH,
          16,
          isNeon ? "#0E1320" : "#141824",
          isNeon ? "rgba(212,255,0,0.22)" : "rgba(255,255,255,0.08)",
          1
        );
        const stripItems = [
          ...(hasRestCard
            ? [
                { k: "⏱️ 总消耗时长", v: cardElapStr, c: "#FFFFFF" },
                { k: "🏃 总奔跑时长", v: cardMovStr, c: "#34D399" },
                { k: "⏸️ 打卡/休息", v: cardRestStr, c: "#FBBF24" },
              ]
            : [{ k: isRace ? "⏱️ 完赛净时" : "⏱️ 用时", v: durStr, c: "#FFFFFF" }]),
          ...(elevVal ? [{ k: "⛰️ 爬升", v: elevVal, c: secAccent }] : []),
          ...(hrVal ? [{ k: "❤️ 平均心率", v: hrVal, c: "#FB7185" }] : []),
          ...(act.trimp ? [{ k: "⚡ 负荷", v: `${Math.round(Number(act.trimp))}`, c: accentColor }] : []),
        ].slice(0, 4);
        const colW = (contentW - 28) / Math.max(1, stripItems.length);
        stripItems.forEach((it, idx) => {
          const cx = padX + 14 + idx * colW;
          ctx.font = makeFont(13, "normal");
          ctx.fillStyle = "#9CA3AF";
          ctx.fillText(it.k, cx, metricsY + 26);
          ctx.fillStyle = it.c;
          drawFittedText(it.v, cx, metricsY + 58, colW - 10, 22, 15, true, true);
        });
      }

      // Optional Compact 1-Line Daily Plan Pill (defaults OFF)
      if (showDailyPlan) {
        const planPillY = metricsY + belowMetricsH + planPillGap;
        drawRoundRect(
          ctx,
          padX,
          planPillY,
          contentW,
          planPillH,
          14,
          isPaper ? "#F8FAFC" : "#131722",
          isPaper ? "#E2E8F0" : isRace ? "rgba(251,191,36,0.35)" : "rgba(56,189,248,0.28)",
          1
        );
        const compPct = Number(act.completion_pct || 0);
        const pctBadge = isRace && plan.badge_text ? String(plan.badge_text) : `达成 ${compPct}%`;
        ctx.font = makeFont(14, "bold", true);
        const bW = Math.ceil(ctx.measureText(pctBadge).width + 24);
        const bX = padX + contentW - bW - 10;
        drawRoundRect(
          ctx,
          bX,
          planPillY + 10,
          bW,
          28,
          14,
          isPaper ? "#ECFDF5" : "rgba(16,185,129,0.16)",
          isPaper ? "#10B981" : "rgba(16,185,129,0.45)",
          1
        );
        ctx.fillStyle = isPaper ? "#059669" : "#34D399";
        ctx.fillText(pctBadge, bX + 12, planPillY + 29);

        ctx.fillStyle = isPaper ? "#334155" : "#E5E7EB";
        drawFittedText(
          `${isRace ? "🏁 目标" : "📋 课表"} · ${String(plan.title || "有氧耐力跑")} (${plan.distance_km || 0}km)`,
          padX + 14,
          planPillY + 30,
          bX - (padX + 24),
          16,
          12,
          true
        );
      }

      // Section 4: Short Witty Coach Punchline Card (hidden when activeCommKey === "none")
      if (showCommCard) {
        ctx.save();
        drawRoundRect(
          ctx,
          padX,
          commY,
          contentW,
          commH,
          18,
          isPaper ? "#F8FAFC" : isNeon ? "#0D111C" : "#151422",
          isPaper ? "#E2E8F0" : isNeon ? "rgba(56,189,248,0.38)" : "rgba(252,76,2,0.32)",
          1.2
        );
        ctx.clip();
        drawRoundRect(ctx, padX, commY + 18, 5, commH - 36, 2.5, accentColor);

        ctx.font = makeFont(17, "bold");
        ctx.fillStyle = isPaper ? "#111827" : accentColor;
        const coachLabel = isRace ? "👨‍🏫 Canova 教练金句" : "👨‍🏫 Canova 教练点评";
        ctx.fillText(coachLabel, padX + 20, commY + 34);

        const tagText = String(d.highlight_tag || "节奏在线").trim();
        if (tagText) {
          ctx.font = makeFont(13, "bold");
          const htW = Math.ceil(ctx.measureText(tagText).width + 22);
          const htX = padX + contentW - htW - 16;
          drawRoundRect(
            ctx,
            htX,
            commY + 14,
            htW,
            28,
            14,
            isPaper ? "#FFF7ED" : "rgba(252,76,2,0.16)",
            isPaper ? "#FDBA74" : "rgba(252,76,2,0.45)",
            1
          );
          ctx.fillStyle = isPaper ? "#C2410C" : "#FF8A4C";
          ctx.fillText(tagText, htX + 11, commY + 33);
        }

        const fallbackQuote = d.punchy_commentary || d.canova_commentary || "";
        const cardQuote = (customCommentary || fallbackQuote).trim();
        if (cardQuote) {
          ctx.font = makeFont(19, "normal");
          ctx.fillStyle = isPaper ? "#374151" : "#F3F4F6";
          drawWrappedText(ctx, `“${cardQuote}”`, padX + 20, commY + 72, contentW - 40, 32, 3);
        } else if (d.is_critique_hidden) {
          ctx.font = makeFont(16, "normal");
          ctx.fillStyle = isPaper ? "#6B7280" : "#9CA3AF";
          drawWrappedText(
            ctx,
            "🔒 该跑者已将 Canova 教练评语设为仅自己或特定范围可见",
            padX + 20,
            commY + 78,
            contentW - 40,
            30,
            2
          );
        }
        ctx.restore();
      }

      // Section 5: Minimal 2-Line Footer + 92x92 QR
      ctx.save();
      drawRoundRect(
        ctx,
        padX,
        footerY,
        contentW,
        footerH,
        18,
        isPaper ? "#F8FAFC" : "#111520",
        isPaper ? "#E2E8F0" : "rgba(255,255,255,0.10)",
        1
      );
      ctx.clip();
      const qrSize = 92;
      const qrBoxX = padX + contentW - qrSize - 12;
      const qrBoxY = footerY + (footerH - qrSize) / 2;
      const footerLeftMaxW = qrBoxX - (padX + 18) - 14;

      ctx.fillStyle = isPaper ? "#111827" : "#FFFFFF";
      drawFittedText(`${runnerName} · 万跑团`, padX + 20, footerY + 46, footerLeftMaxW, 21, 15, true);
      ctx.fillStyle = isPaper ? "#6B7280" : "#9CA3AF";
      drawFittedText("长按识别小程序码 · 查看完整训练与跑团动态", padX + 20, footerY + 78, footerLeftMaxW, 15, 12);

      drawRoundRect(ctx, qrBoxX, qrBoxY, qrSize, qrSize, 12, "#FFFFFF", isPaper ? "#E5E7EB" : undefined, 1);
      if (qrImg) {
        ctx.drawImage(qrImg, qrBoxX + 4, qrBoxY + 4, qrSize - 8, qrSize - 8);
      }
      ctx.restore();

      setPosterDataUrl(canvas.toDataURL("image/jpeg", 0.92));
    };

    render();
    return () => {
      cancelled = true;
    };
  }, [
    open,
    shareData,
    userPhotoDataUrl,
    revivedPhotoDataUrl,
    useRevivedPhoto,
    zinePhotoDataUrl,
    useZinePhoto,
    photoFocusX,
    photoFocusY,
    overlayMode,
    trackPosition,
    showDailyPlan,
    cardStyle,
    fontStyle,
    activeCommKey,
    customCommentary,
    isLightTheme,
  ]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-4xl max-h-[92vh] bg-[#12151e] border border-white/15 rounded-3xl flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div>
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <span>{cardMode === "race" ? "🏅 赛事完赛纪念分享卡" : "📸 个人打卡分享朋友圈卡片"}</span>
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              视觉大片核心 · 卡片风格与字体选择 · 突出跑量/配速 · 有梗教练点评 · 智能人脸置中 · 小程序码
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full bg-white/5 hover:bg-white/10 text-zinc-300 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 md:grid-cols-12 gap-6">
          {/* Left Controls */}
          <div className="md:col-span-5 space-y-4">
            {/* Mode Switcher */}
            {completedRaces.length > 0 && (
              <div className="bg-[#181c28] border border-white/10 rounded-2xl p-4 space-y-2.5">
                <div className="text-xs font-bold text-zinc-300 flex items-center gap-1.5">
                  <Trophy className="w-4 h-4 text-amber-400" />
                  <span>切换分享卡模式</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => {
                      setCardMode("workout");
                      fetchCardData(selectedActId || recentRuns[0]?.id, undefined);
                    }}
                    className={`py-2 px-3 rounded-xl text-xs font-bold border transition ${
                      cardMode === "workout"
                        ? "bg-[#FC4C02] border-[#FC4C02] text-white shadow-sm"
                        : "bg-white/5 border-white/10 text-zinc-400"
                    }`}
                  >
                    🏃 日常训练打卡
                  </button>
                  <button
                    onClick={() => {
                      const rId = selectedRaceId || completedRaces[0]?.id;
                      setCardMode("race");
                      setSelectedRaceId(String(rId));
                      fetchCardData(undefined, String(rId));
                    }}
                    className={`py-2 px-3 rounded-xl text-xs font-bold border transition ${
                      cardMode === "race"
                        ? "bg-amber-500/20 border-amber-400 text-amber-300"
                        : "bg-white/5 border-white/10 text-zinc-400"
                    }`}
                  >
                    🏅 已完赛赛事 ({completedRaces.length})
                  </button>
                </div>

                {cardMode === "race" && (
                  <select
                    value={selectedRaceId}
                    onChange={(e) => {
                      setSelectedRaceId(e.target.value);
                      setHasCustomPhoto(false);
                      fetchCardData(undefined, e.target.value);
                    }}
                    className="w-full bg-[#0e1118] border border-amber-400/40 rounded-xl px-3 py-2 text-xs text-amber-200 mt-1"
                  >
                    {completedRaces.map((rc) => (
                      <option key={rc.id} value={rc.id}>
                        {rc.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {/* Card Style & Font Style */}
            <div className="bg-[#181c28] border border-white/10 rounded-2xl p-4 space-y-3">
              <div className="space-y-2">
                <div className="text-xs font-bold text-zinc-300 flex items-center justify-between">
                  <span>🎨 卡片视觉风格</span>
                  <span className="text-[11px] font-normal text-zinc-400">视觉优先海报</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { key: "revival", label: "🎨 纸感手绘" },
                    { key: "zine", label: "📰 极简志画" },
                    { key: "neon", label: "⚡ 赛博黑金" },
                  ].map((st) => (
                    <button
                      key={st.key}
                      onClick={() => {
                        const k = st.key as PosterStyleKey;
                        setCardStyle(k);
                        if (k === "revival") {
                          setFontStyle("handwriting");
                          if (userPhotoDataUrl && !revivedPhotoDataUrl && !revivingPhoto) {
                            handleRevivePhoto(userPhotoDataUrl, "revival");
                          }
                        } else if (k === "zine") {
                          if (userPhotoDataUrl && !zinePhotoDataUrl && !revivingPhoto) {
                            handleRevivePhoto(userPhotoDataUrl, "zine");
                          }
                        }
                      }}
                      className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        cardStyle === st.key
                          ? "bg-[#FC4C02] border-[#FC4C02] text-white shadow-sm"
                          : "bg-white/5 border-white/10 text-zinc-400 hover:text-white"
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 pt-1 border-t border-white/10">
                <div className="text-xs font-bold text-zinc-300">🔤 数据字体风格</div>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { key: "handwriting", label: "✍️ 文艺手写" },
                    { key: "athletic", label: "⚡ 速度斜体" },
                    { key: "bold", label: "💪 现代黑体" },
                  ].map((ft) => (
                    <button
                      key={ft.key}
                      onClick={() => setFontStyle(ft.key as FontStyleKey)}
                      className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        fontStyle === ft.key
                          ? "bg-[#FC4C02]/20 border-[#FC4C02] text-[#FC4C02]"
                          : "bg-white/5 border-white/10 text-zinc-400 hover:text-white"
                      }`}
                    >
                      {ft.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Photo Picker + Smart Face Focus */}
            <div className="bg-[#181c28] border border-white/10 rounded-2xl p-4 space-y-3">
              <div className="text-xs font-bold text-zinc-300 flex items-center gap-1.5">
                <Camera className="w-4 h-4 text-[#FC4C02]" />
                <span>1. 选择跑步/完赛照片（自动人脸置中）</span>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleFileChange}
              />
              <div className="flex gap-2">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#FC4C02] to-[#ff7a00] text-white text-xs font-bold hover:opacity-95 transition"
                >
                  {userPhotoDataUrl ? "🖼️ 更换照片 (智能人脸置中)" : "📸 选择照片 (智能人脸置中)"}
                </button>
                {userPhotoDataUrl && (
                  <button
                    onClick={() => {
                      setHasCustomPhoto(false);
                      setUserPhotoDataUrl("");
                      setRevivedPhotoDataUrl("");
                      setUseRevivedPhoto(false);
                      setZinePhotoDataUrl("");
                      setUseZinePhoto(false);
                    }}
                    className="py-2.5 px-3 rounded-xl bg-white/10 text-zinc-300 text-xs hover:bg-white/15 transition"
                  >
                    默认背景
                  </button>
                )}
              </div>

              {(cardStyle === "revival" || cardStyle === "zine") && userPhotoDataUrl && (
                <div className="flex items-center gap-2 pt-1">
                  <button
                    onClick={() => handleRevivePhoto(undefined, cardStyle === "zine" ? "zine" : "revival")}
                    disabled={revivingPhoto}
                    className="flex-1 py-2 px-3 rounded-xl bg-amber-500/15 border border-amber-400/50 text-amber-200 text-xs font-bold hover:bg-amber-500/25 transition disabled:opacity-60"
                  >
                    {cardStyle === "zine"
                      ? revivingPhoto
                        ? "📰 正在生成志画..."
                        : zinePhotoDataUrl
                        ? "🔄 重新生成极简志画"
                        : "📰 转为极简志画（独立志拼贴）"
                      : revivingPhoto
                      ? "🎨 正在手绘焕新..."
                      : revivedPhotoDataUrl
                      ? "🔄 重新生成手绘插画"
                      : "✨ AI 废片焕新（水彩手绘）"}
                  </button>
                  {(cardStyle === "zine" ? zinePhotoDataUrl : revivedPhotoDataUrl) && (
                    <button
                      onClick={() =>
                        cardStyle === "zine" ? setUseZinePhoto((v) => !v) : setUseRevivedPhoto((v) => !v)
                      }
                      className="py-2 px-3 rounded-xl bg-white/10 text-zinc-200 text-xs font-semibold hover:bg-white/15 transition"
                    >
                      {cardStyle === "zine" ? (useZinePhoto ? "看原图" : "看志画") : useRevivedPhoto ? "看原图" : "看手绘"}
                    </button>
                  )}
                </div>
              )}

              {userPhotoDataUrl && (
                <div className="bg-[#0e1118] border border-emerald-500/30 rounded-xl p-3 space-y-2">
                  <div className="text-[11px] text-emerald-400 font-semibold">
                    🎯 {detectingFace ? "正在识别人脸位置..." : faceDetected ? "✨ 已自动识别人脸并置中" : "✨ 已智能锁定人像头部置中"}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { k: "auto", l: "🤖 自动人脸" },
                      { k: "top", l: "⬆️ 露头顶" },
                      { k: "upper", l: "👤 头部黄金位" },
                      { k: "center", l: "⏺️ 几何正中" },
                      { k: "bottom", l: "⬇️ 偏下全身" },
                    ].map((p) => (
                      <button
                        key={p.k}
                        onClick={() => applyFocusPreset(p.k as any)}
                        className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition ${
                          focusPreset === p.k
                            ? "bg-emerald-600 border-emerald-600 text-white"
                            : "bg-white/5 border-white/10 text-zinc-400"
                        }`}
                      >
                        {p.l}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <span className="text-[11px] text-zinc-400">上下微调</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(photoFocusY * 100)}
                      onChange={(e) => {
                        setFocusPreset("upper");
                        setPhotoFocusY(Number(e.target.value) / 100);
                      }}
                      className="flex-1 accent-[#FC4C02]"
                    />
                    <span className="text-[11px] text-[#FC4C02] font-mono font-bold w-9 text-right">
                      {Math.round(photoFocusY * 100)}%
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Overlay Mode */}
            <div className="bg-[#181c28] border border-white/10 rounded-2xl p-4 space-y-3">
              <div className="text-xs font-bold text-zinc-300 flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-[#FC4C02]" />
                <span>2. 地图轨迹 / 间歇心率 / 海拔叠加</span>
              </div>
              {cardStyle === "revival" || cardStyle === "zine" ? (
                <div className="rounded-xl bg-[#0e1118] border border-amber-400/25 px-3 py-2.5 text-[11px] text-amber-200/90 leading-relaxed">
                  {cardStyle === "zine"
                    ? "📰 极简志画模版采用复古植物纤维手工纸感与左下角彩色孔版拼贴构图，数据、随笔与落款轻盈分布于四周留白处，图文完全分离。"
                    : "🎨 纸感手绘模版自动保持白纸留白与图文完全分离，主要数据与教练手写随笔均排版在插画上下空白纸面，绝不遮挡照片/插画。"}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5">
                {[
                  { key: "both", label: "轨迹+海拔" },
                  { key: "telemetry", label: "⚡ 间歇/配速心率" },
                  { key: "map", label: "仅轨迹" },
                  { key: "elevation", label: "仅海拔" },
                  { key: "none", label: "纯净大片" },
                ].map((m) => (
                  <button
                    key={m.key}
                    onClick={() => {
                      const modeVal = m.key as any;
                      setOverlayMode(modeVal);
                      if (modeVal === "telemetry" && activeCommKey !== "none") {
                        const ivOpt = commentaryOptions.find((o) => o.key === "interval");
                        if (ivOpt) {
                          setActiveCommKey(ivOpt.key);
                          setCustomCommentary(ivOpt.text);
                        }
                      }
                    }}
                    className={`py-1.5 px-2.5 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                      overlayMode === m.key
                        ? "bg-[#FC4C02] border-[#FC4C02] text-white shadow-sm"
                        : "bg-white/5 border-white/10 text-zinc-400 hover:text-white"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {(overlayMode === "both" || overlayMode === "map") && (
                <div className="pt-2 space-y-2">
                  <div className="text-[11px] text-zinc-400">轨迹在照片上的位置：</div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => setTrackPosition("corner")}
                      className={`py-1.5 px-2 rounded-xl text-xs font-semibold border transition ${
                        trackPosition === "corner"
                          ? "bg-[#FC4C02]/15 border-[#FC4C02] text-[#FC4C02]"
                          : "bg-white/5 border-white/10 text-zinc-400"
                      }`}
                    >
                      右上悬浮窗 (不挡人像)
                    </button>
                    <button
                      onClick={() => setTrackPosition("center")}
                      className={`py-1.5 px-2 rounded-xl text-xs font-semibold border transition ${
                        trackPosition === "center"
                          ? "bg-[#FC4C02]/15 border-[#FC4C02] text-[#FC4C02]"
                          : "bg-white/5 border-white/10 text-zinc-400"
                      }`}
                    >
                      居中大轨迹 (Strava风)
                    </button>
                  </div>
                </div>
              )}
                </>
              )}
            </div>

            {/* Run Switcher (Workout mode) */}
            {cardMode === "workout" && recentRuns.length > 1 && (
              <div className="bg-[#181c28] border border-white/10 rounded-2xl p-4 space-y-2.5">
                <div className="text-xs font-bold text-zinc-300 flex items-center gap-1.5">
                  <Mountain className="w-4 h-4 text-[#FC4C02]" />
                  <span>3. 切换打卡跑步记录</span>
                </div>
                <select
                  value={selectedActId}
                  onChange={(e) => {
                    setSelectedActId(e.target.value);
                    fetchCardData(e.target.value, undefined);
                  }}
                  className="w-full bg-[#0e1118] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
                >
                  {recentRuns.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label} - {r.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Canova / Captain Commentary */}
            <div className="bg-[#181c28] border border-white/10 rounded-2xl p-4 space-y-3">
              <div className="text-xs font-bold text-zinc-300 flex items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-[#FC4C02]" />
                  <span>4. Canova 教练金句点评</span>
                </span>
                <span className="text-[11px] font-normal text-zinc-400">精简 80 字内</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {commentaryOptions.map((opt) => (
                  <button
                    key={opt.key}
                    onClick={() => {
                      setActiveCommKey(opt.key);
                      setCustomCommentary(opt.text);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                      activeCommKey === opt.key
                        ? "bg-[#FC4C02]/15 border-[#FC4C02] text-[#FC4C02]"
                        : "bg-white/5 border-white/10 text-zinc-400"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {activeCommKey !== "none" && (
                <textarea
                  value={customCommentary}
                  onChange={(e) => setCustomCommentary(e.target.value)}
                  maxLength={80}
                  rows={3}
                  placeholder="输入精简有梗的一句话教练点评（最多 80 字）..."
                  className="w-full bg-[#0e1118] border border-white/10 rounded-xl p-2.5 text-xs text-zinc-200 leading-relaxed focus:outline-none focus:border-[#FC4C02]"
                />
              )}
            </div>

            {/* Download Action */}
            {posterDataUrl && (
              <a
                href={posterDataUrl}
                download={`RGM_${cardMode === "race" ? "完赛分享卡" : "打卡分享卡"}_${shareData?.actual_data?.date || "today"}.jpg`}
                className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-[#FC4C02] to-[#EA580C] text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg shadow-[#FC4C02]/25 hover:opacity-95 transition"
              >
                <Download className="w-4 h-4" />
                <span>下载高清分享卡片 (发朋友圈)</span>
              </a>
            )}
          </div>

          {/* Right Live Poster Preview */}
          <div className="md:col-span-7 flex flex-col items-center justify-center bg-[#0b0d13] border border-white/5 rounded-2xl p-4">
            {loading ? (
              <div className="py-24 flex flex-col items-center gap-3 text-zinc-400 text-xs">
                <RefreshCw className="w-6 h-6 text-[#FC4C02] animate-spin" />
                <span>正在合成分享卡片...</span>
              </div>
            ) : posterDataUrl ? (
              <img
                src={posterDataUrl}
                alt="Personal Moments Share Card"
                className="w-full max-w-[380px] rounded-2xl shadow-2xl border border-white/10"
              />
            ) : null}
            <canvas ref={canvasRef} className="hidden" />
          </div>
        </div>
      </div>
    </div>
  );
}
