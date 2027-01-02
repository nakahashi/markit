import {useCallback, useEffect, useState, type ChangeEvent} from 'react';
import {FONT_SIZES} from '../shared/font';
import type {PostFont} from '../shared/types';

// パソコンに入っているフォントの種類の名前。太さ違いなどはまとめる
async function loadFamilies(): Promise<string[]> {
  const fonts = await window.queryLocalFonts();
  // . で始まるものは、OS が内部で使うフォント
  return [...new Set(fonts.map(({family}) => family))]
    .filter((family) => family !== '' && !family.startsWith('.'))
    .toSorted((a, b) => a.localeCompare(b, 'ja'));
}

// 読み込めるまでは null
function useFamilies(): string[] | null {
  const [families, setFamilies] = useState<string[] | null>(null);

  useEffect(() => {
    const load = () => {
      // 一覧は、画面が見えているあいだしか取れない
      if (document.visibilityState !== 'visible') {
        return;
      }
      document.removeEventListener('visibilitychange', load);
      loadFamilies().then(setFamilies, (error: unknown) => {
        // 取れなくても、「標準」と大きさは選べるようにする
        console.error(error);
        setFamilies([]);
      });
    };
    document.addEventListener('visibilitychange', load);
    load();
    return () => document.removeEventListener('visibilitychange', load);
  }, []);

  return families;
}

interface FontSelectProps {
  font: PostFont;
  onChange: (font: PostFont) => void;
}

// フォントの種類を選ぶ一覧。「標準」は初期フォントの種類
export function FamilySelect({font, onChange}: FontSelectProps) {
  const families = useFamilies();
  const handleChange = useCallback((e: ChangeEvent<HTMLSelectElement>) =>
    onChange({...font, family: e.target.value || null}), [font, onChange]);
  const {family} = font;

  return (
    <select className="select" id="font-family" aria-label="フォントの種類" value={family ?? ''} onChange={handleChange}>
      <option value="">標準</option>
      {/* 選んであるフォントがパソコンにないときも、選んだ名前が分かるようにする */}
      {family !== null && !families?.includes(family) && (
        <option value={family}>{families ? `${family}（見つかりません）` : family}</option>
      )}
      {families?.map((name) => <option key={name} value={name}>{name}</option>)}
    </select>
  );
}

// 文字の大きさを選ぶ一覧
export function SizeSelect({font, onChange}: FontSelectProps) {
  const handleChange = useCallback((e: ChangeEvent<HTMLSelectElement>) =>
    onChange({...font, size: Number(e.target.value)}), [font, onChange]);

  return (
    <select className="select" id="font-size" aria-label="文字の大きさ" value={font.size} onChange={handleChange}>
      {FONT_SIZES.map((size) => <option key={size} value={size}>{size} px</option>)}
    </select>
  );
}
