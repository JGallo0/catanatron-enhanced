import { useEffect, useState } from "react";
import { useLanguage } from "../i18n";
import { getBoardReadiness } from "../utils/apiClient";

export default function BoardResumeControls({ gameId, roomCode }: { gameId: string; roomCode: string }) {
  const { t } = useLanguage();
  const [answer, setAnswer] = useState<boolean>();
  const [status, setStatus] = useState<Awaited<ReturnType<typeof getBoardReadiness>>>();
  const [error, setError] = useState(false);
  const [updating, setUpdating] = useState(true);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async (nextAnswer?: boolean) => {
      setUpdating(true);
      try {
        const result = await getBoardReadiness(gameId, roomCode, nextAnswer);
        if (!active) return;
        setStatus(result);
        setError(false);
        if (result.room.status !== "PAUSED") return;
      } catch {
        if (!active) return;
        setError(true);
      } finally {
        if (active) setUpdating(false);
      }
      timer = setTimeout(() => void poll(answer), 3500);
    };
    void poll(answer);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [gameId, roomCode, answer]);

  const humans = status?.room.seats.filter((seat) => !seat.is_bot) ?? [];

  return (
    <div className="game-board-resume">
      {humans.length > 0 && (
        <ul aria-label={t("Prontidão dos jogadores", "Player readiness")}>
          {humans.map((seat) => (
            <li key={seat.color}>
              {seat.player_name} <span>{status?.ready_colors.includes(seat.color)
                ? t("✓ Pronto", "✓ Ready") : t("Aguardando", "Waiting")}</span>
            </li>
          ))}
        </ul>
      )}
      {status?.room.my_color && status.room.status === "PAUSED" && (
        <button type="button" className="game-paused-overlay__btn game-paused-overlay__btn--primary"
          disabled={updating}
          onClick={() => { setUpdating(true); setAnswer(!answer); }}>
          {answer ? t("Cancelar confirmação", "Cancel confirmation") : t("Pronto para continuar", "Ready to continue")}
        </button>
      )}
      {error && <p role="status">{t("Não foi possível atualizar a prontidão. Tentando novamente.", "Could not update readiness. Retrying.")}</p>}
    </div>
  );
}
