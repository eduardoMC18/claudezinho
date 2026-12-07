import { useEffect, useState } from 'react';
import type { ExRef } from './api';
import { useChat } from './chat/useChat';
import { GlassProvider } from './glass/GlassProvider';
import { CodeLab } from './screens/CodeLab';
import { Exercises } from './screens/Exercises';
import { Reader } from './screens/Reader';
import type { CiteTarget } from './screens/ChatPanel';
import { Settings } from './screens/Settings';
import { StudyDashboard } from './screens/StudyDashboard';
import { DynamicIsland } from './study/DynamicIsland';
import { SessionDetail } from './study/SessionDetail';
import { useStudy } from './study/useStudy';
import { Sidebar, type ScreenId } from './ui/Sidebar';
import { useSidebar } from './ui/useSidebar';
import { runSelfTest } from './selftest';

export function App() {
  const [screen, setScreen] = useState<ScreenId>('reader');
  const [pending, setPending] = useState<CiteTarget | null>(null);
  const chat = useChat(); // fora das telas: uma resposta em andamento continua ao trocar de tela
  const sidebar = useSidebar();
  const study = useStudy(); // fora das telas: a sessão continua ao navegar
  const [detail, setDetail] = useState<string | null>(null);
  // fim de sessão: a ilha mostra a conclusão por um instante antes do resultado
  const [resultId, setResultId] = useState<string | null>(null);
  const finishedId = study.finished?.id ?? null;
  useEffect(() => {
    if (!finishedId) { setResultId(null); return; }
    const t = window.setTimeout(() => setResultId(finishedId), 1400);
    return () => window.clearTimeout(t);
  }, [finishedId]);
  const finishing = !!finishedId && resultId !== finishedId;
  // fechado sem ter sido carregado: some agora, mas continua não visto no servidor
  const [postponed, setPostponed] = useState<string | null>(null);
  const resultReady = !!resultId && resultId === finishedId && resultId !== postponed;
  const closeResult = (seen: boolean) => {
    setPostponed(resultId);
    if (seen) study.dismissResult();
  };
  const islandOn = !!study.active || finishing;
  useEffect(() => { window.__glass?.engine?.kick(450); }, [islandOn]);

  // a largura da barra anima em CSS; o vidro precisa redesenhar a cada quadro enquanto isso
  useEffect(() => { window.__glass?.engine?.kick(450); }, [sidebar.collapsed]);

  useEffect(() => {
    void window.estudo.info().then((info) => { if (info.selfTest) void runSelfTest(); });
  }, []);

  /** Clique numa referência de outra tela: troca para o Leitor e deixa o PDF na página citada. */
  const openReference = (r: ExRef) => {
    setPending({ slot: r.slot, page: r.page, documentId: r.document_id });
    setScreen('reader');
  };

  const openLab = (exerciseId: string) => {
    try { localStorage.setItem('estudotron.codelab.last', exerciseId); } catch { /* sem armazenamento */ }
    setScreen('codelab');
  };

  return (
    <GlassProvider>
      <div className="app" data-sidebar={sidebar.collapsed ? 'collapsed' : 'expanded'} data-island={islandOn ? '1' : '0'}>
        <Sidebar screen={screen} onSelect={setScreen} collapsed={sidebar.collapsed} onToggle={sidebar.toggle} />
        <div className="main">
          {screen === 'reader' && <Reader chat={chat} pending={pending} onPendingDone={() => setPending(null)} onOpenSettings={() => setScreen('settings')} />}
          {screen === 'exercises' && (
            <Exercises onOpenReader={() => setScreen('reader')} onOpenSettings={() => setScreen('settings')} onOpenReference={openReference} />
          )}
          {screen === 'codelab' && (
            <CodeLab onOpenReader={() => setScreen('reader')} onOpenSettings={() => setScreen('settings')} onOpenReference={openReference} />
          )}
          {screen === 'study' && <StudyDashboard api={study} onOpenSession={setDetail} />}
          {screen === 'settings' && <Settings />}
        </div>
      </div>
      <DynamicIsland study={study} finishing={finishing} screen={screen} />
      {/* um modal por vez: com um detalhe aberto, o resultado espera ele ser fechado */}
      {detail ? (
        <SessionDetail key={'detail-' + detail} id={detail} result={false} version={study.version} onClose={() => setDetail(null)}
          onOpenReference={openReference} onOpenLab={openLab} />
      ) : resultReady && (
        <SessionDetail key={'result-' + resultId} id={resultId!} result onClose={closeResult}
          onViewDetails={() => { setDetail(resultId); closeResult(true); }} onOpenReference={openReference} onOpenLab={openLab} />
      )}
    </GlassProvider>
  );
}
