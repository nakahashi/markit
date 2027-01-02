import {useCallback, useEffect, useState, type ChangeEvent} from 'react';
import {createRoot} from 'react-dom/client';
import './settings.scss';
import {isPostColor, POST_COLORS, type PostFont, type Settings} from '../shared/types';
import {FamilySelect, SizeSelect} from './font-select';

// preload で公開されたAPI（設定の読み書きはメインプロセスが行う）
const markitSettings = window.markitSettings;

const selectFolder = () => markitSettings.selectFolder();
const openFolder = () => markitSettings.openFolder();
const cleanImages = () => markitSettings.cleanUnusedImages();
// フォルダを開くボタンの名前は OS のファイルマネージャーに合わせる
const openFolderLabel = navigator.userAgent.includes('Mac') ? 'Finder で表示' : 'エクスプローラーで表示';

// 設定の画面。macOS のシステム設定のように、角丸のグループの中に「項目名 … 操作」の行を並べる。
// 変更はその場でメインプロセスへ送って反映する（保存ボタンはない）
function SettingsView() {
  const [settings, setSettings] = useState<Settings | null>(null);

  useEffect(() => {
    markitSettings.onChanged(setSettings);
    void markitSettings.get().then(setSettings);
  }, []);

  const changeConfirm = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    const confirm = e.target.checked;
    setSettings((current) => current && {...current, confirmPermanentDelete: confirm});
    markitSettings.setConfirmPermanentDelete(confirm);
  }, []);

  const changeColor = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    const color = e.target.value;
    if (isPostColor(color)) {
      setSettings((current) => current && {...current, newPostColor: color});
      markitSettings.setNewPostColor(color);
    }
  }, []);

  const changeFont = useCallback((newPostFont: PostFont) => {
    setSettings((current) => current && {...current, newPostFont});
    markitSettings.setNewPostFont(newPostFont);
  }, []);

  if (!settings) {
    return null;
  }

  return (
    <main className="settings">
      <section className="group">
        <div className="row row-folder">
          <div className="row-label">
            <span>付箋フォルダ</span>
            <span className="folder" id="folder" title={settings.folder}>{settings.folder}</span>
            <span className="description" id="archive-description">アーカイブは、この中の archive フォルダに入ります</span>
          </div>
          <div className="row-control">
            <button type="button" className="button" id="open-folder" onClick={openFolder}>
              {openFolderLabel}
            </button>
            <button type="button" className="button" id="select-folder" onClick={selectFolder}>
              変更...
            </button>
          </div>
        </div>
      </section>

      <section className="group">
        <div className="row">
          <div className="row-label">
            <span id="new-post-color-label">新しい付箋の色</span>
            <span className="description">すでにある付箋の色は、付箋の右クリックで変えられます</span>
          </div>
          <div className="row-control" role="radiogroup" aria-labelledby="new-post-color-label">
            {POST_COLORS.map(({value, label}) => (
              <input
                key={value}
                type="radio"
                name="new-post-color"
                className="swatch"
                data-color={value}
                value={value}
                title={label}
                aria-label={label}
                checked={settings.newPostColor === value}
                onChange={changeColor}
              />
            ))}
          </div>
        </div>
      </section>

      <section className="group">
        <div className="row">
          <div className="row-label">
            <span>新しい付箋のフォント</span>
            <span className="description">今ある付箋は変わりません</span>
          </div>
          <div className="row-control">
            <FamilySelect font={settings.newPostFont} onChange={changeFont}/>
            <SizeSelect font={settings.newPostFont} onChange={changeFont}/>
          </div>
        </div>
      </section>

      <section className="group">
        <label className="row" htmlFor="confirm-permanent-delete">
          <div className="row-label">
            <span>完全に削除するときに確認する</span>
            <span className="description">オフにすると、確認のダイアログを出さずにすぐ削除します</span>
          </div>
          <div className="row-control">
            <input
              type="checkbox"
              role="switch"
              className="switch"
              id="confirm-permanent-delete"
              checked={settings.confirmPermanentDelete}
              onChange={changeConfirm}
            />
          </div>
        </label>
      </section>

      <section className="group">
        <div className="row">
          <div className="row-label">
            <span>使っていない画像</span>
            <span className="description">どの付箋にも書かれていない、付箋に入れた画像を消します</span>
          </div>
          <div className="row-control">
            <button type="button" className="button" id="clean-images" onClick={cleanImages}>
              片付ける...
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}

createRoot(document.getElementById('container')!).render(<SettingsView />);
