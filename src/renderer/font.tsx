import {useCallback, useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import './settings.scss';
import type {PostFont} from '../shared/types';
import {FamilySelect, SizeSelect} from './font-select';

// preload で公開されたAPI（付箋への反映と保存はメインプロセスが行う）
const markitFont = window.markitFont;

// 付箋 1 枚のフォントを選ぶ画面。見た目は設定の画面に揃える。選ぶとその場で付箋に反映する
function FontView() {
  const [font, setFont] = useState<PostFont | null>(null);

  useEffect(() => {
    void markitFont.get().then(setFont);
  }, []);

  const change = useCallback((next: PostFont) => {
    setFont(next);
    markitFont.set(next);
  }, []);

  if (!font) {
    return null;
  }

  return (
    <main className="settings">
      <section className="group">
        <div className="row">
          <span>種類</span>
          <FamilySelect font={font} onChange={change}/>
        </div>
        <div className="row">
          <span>大きさ</span>
          <SizeSelect font={font} onChange={change}/>
        </div>
      </section>
    </main>
  );
}

createRoot(document.getElementById('container')!).render(<FontView />);
