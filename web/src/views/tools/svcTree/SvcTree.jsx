/**
 * 서비스 인벤토리 — vCenter 의 폴더 구조를 그대로 서비스 트리로 쓴다(시안 docs/design/svc-inventory-vcenter-tree, 2026-12-22 컨펌).
 *   #/tools/svc-inventory           본 화면(보기만)
 *   #/tools/svc-inventory/settings  설정(쓰기 계정 — 고친 것은 포탈에만 저장한다)
 * 고른 폴더와 펼침은 여기서 들고 있다 — 설정에 다녀와도 보던 자리로 돌아온다.
 */
import React, { useEffect, useState } from 'react';
import './svcTree.css';
import { Main } from './Main.jsx';
import { Settings } from './Settings.jsx';
import { routeOf, TREE_BASE } from './svcTreeText.js';
import { isUnderBase } from '../../../hooks/hashTab.js';

export default function SvcTree({ onBack, title }) {
  const [route, setRoute] = useState(() => routeOf(window.location.hash)); const [nav, setNav] = useState(() => ({ sel: '', opened: new Set() }));
  useEffect(() => {
    const on = () => { if (isUnderBase(window.location.hash, TREE_BASE)) setRoute(routeOf(window.location.hash)); };
    on(); window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on);
  }, []);
  return route === 'settings' ? <Settings onBack={onBack} title={title} nav={nav} setNav={setNav} /> : <Main onBack={onBack} title={title} nav={nav} setNav={setNav} />;
}
