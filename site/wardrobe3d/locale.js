// Reader codes and shared wardrobe vocabulary come from avatar_creator/locale.js.
const StudioLocale = (() => {
  const rows = `
3D Beta|3D 测试版|3D ベータ|3D 베타
Login scenes|登录场景|ログインシーン|로그인 화면
Music on|音乐开|音楽オン|음악 켜짐
Music off|音乐关|音楽オフ|음악 꺼짐
Loading music…|正在加载音乐…|音楽を読み込み中…|음악을 불러오는 중…
Press Music to play.|点击音乐按钮播放。|音楽ボタンを押して再生してください。|음악 버튼을 눌러 재생하세요.
Music unavailable. Try again.|音乐暂时无法播放，请重试。|音楽を再生できません。もう一度お試しください。|음악을 재생할 수 없습니다. 다시 시도해 주세요.
Season|赛季|シーズン|시즌
Starter|初始篇章|序章|서장
Scene navigation|场景导航|シーンの選択|장면 탐색
Previous scene|上一个场景|前のシーン|이전 장면
Next scene|下一个场景|次のシーン|다음 장면
Display|显示|表示|화면
Scene|场景|シーン|장면
Variant|版本|バリエーション|변형
Merlin|梅林|マーリン|멀린
Scene Merlin|场景中的梅林|シーンのマーリン|장면 속 멀린
Settings|设置|設定|설정
Title logo|标题标志|タイトルロゴ|타이틀 로고
Export video|导出视频|動画を書き出す|영상 내보내기
Cancel|取消|キャンセル|취소
Video resolution|视频分辨率|動画の解像度|영상 해상도
Download MP4|下载 MP4|MP4 をダウンロード|MP4 다운로드
Export progress|导出进度|書き出しの進行状況|내보내기 진행률
Opening, one idle loop, then the click ending. No audio.|开场、一次待机循环及点击后的结尾，无音频。|オープニング、待機ループ1回、クリック後のエンディングを収録します。音声はありません。|시작 장면, 대기 동작 한 주기, 클릭 후 마지막 장면까지 담습니다. 소리는 포함되지 않습니다.
H.264 video export is unavailable in this browser.|此浏览器无法导出 H.264 视频。|このブラウザでは H.264 動画を書き出せません。|이 브라우저에서는 H.264 영상을 내보낼 수 없습니다.
Rendering video…|正在渲染视频…|動画を描画中…|영상 렌더링 중…
Finishing video…|正在完成视频…|動画を保存中…|영상 마무리 중…
Export cancelled.|已取消导出。|書き出しをキャンセルしました。|내보내기를 취소했습니다.
Download started.|已开始下载。|ダウンロードを開始しました。|다운로드를 시작했습니다.
Video export failed.|视频导出失败。|動画の書き出しに失敗しました。|영상 내보내기에 실패했습니다.
Upper left|左上角|左上|왼쪽 위
Centered|居中|中央|가운데
Off|关闭|オフ|끄기
Resolution|分辨率|解像度|해상도
Auto|自动|自動|자동
Import look|导入造型|外見を読み込む|외형 불러오기
Import saved look|导入已保存的造型|保存した外見を読み込む|저장한 외형 불러오기
Exit full screen|退出全屏|全画面を終了|전체 화면 닫기
Begin journey|开启旅程|旅を始める|여정 시작
Opening|开场|オープニング|오프닝
Idle|待机|待機中|대기 중
Starting…|开始中…|開始中…|시작 중…
End|结束|終了|종료
Entering…|正在进入…|開始中…|입장 중…
Replay|重播|もう一度見る|다시 보기
From the wardrobe|来自衣橱|衣装室の外見|옷장에서 가져온 외형
Saved looks|已保存的造型|保存した外見|저장한 외형
Imported looks|已导入的造型|読み込んだ外見|불러온 외형
loading 4K lighting…|正在加载 4K 光照…|4K 照明を読み込み中…|4K 조명을 불러오는 중…
using 1080p lighting|使用 1080p 光照|1080p 照明を使用中|1080p 조명 사용 중
Back to wardrobe|返回衣橱|衣装室に戻る|옷장으로 돌아가기
2D version|2D 版|2D版|2D 버전
Start a new 2D look|新建 2D 造型|新しい2Dスタイルを作る|새 2D 외형 만들기
Retry|重试|再試行|다시 시도
3D preview unavailable|3D 预览不可用|3Dプレビューを利用できません|3D 미리보기를 사용할 수 없습니다
Graphics context lost. Recovering preview…|图形连接已中断，正在恢复预览…|描画が中断されました。復旧中…|그래픽 연결이 끊어져 미리보기를 복구하는 중입니다…
Could not load the selected look|无法加载所选造型|選んだスタイルを読み込めません|선택한 외형을 불러올 수 없습니다
This item or preset is unavailable|此外观或预设不可用|このアイテムまたはプリセットは利用できません|이 아이템 또는 프리셋을 사용할 수 없습니다
Could not save this look|无法保存造型|スタイルを保存できません|외형을 저장할 수 없습니다
This look exceeds the portrait-pack size limit.|造型超过肖像包大小限制。|肖像パックの容量を超えています。|초상화 팩의 크기 제한을 초과했습니다.
Drag to rotate · right-drag up or down to pan · scroll to zoom|拖动旋转 · 按住右键上下拖动平移 · 滚动缩放|ドラッグで回転・右ドラッグで上下移動・スクロールでズーム|드래그로 회전 · 오른쪽 버튼으로 위아래 이동 · 스크롤로 확대/축소
3D character preview|3D 角色预览|3Dキャラクタープレビュー|3D 캐릭터 미리보기
Character preview|角色预览|キャラクタープレビュー|캐릭터 미리보기
Gender|性别|性別|성별
View|视图|表示|보기
View angle (degrees)|查看角度（度）|表示角度（度）|보기 각도 (도)
Pose|姿势|ポーズ|포즈
Categories|分类|カテゴリー|분류
Turntable|自动旋转|自動回転|자동 회전
Back to categories|返回分类|カテゴリーに戻る|분류로 돌아가기
Version|款式|バージョン|버전
Experimental|实验性|試験機能|실험 기능
Light follows view|光照随视角旋转|視点に光を追従|시점에 맞춰 조명 회전
Fill hidden legs|补全隐藏的腿部|隠れた脚を補完|가려진 다리 보완
Hair collision|发型防穿模|髪の干渉を補正|머리카락 겹침 보정
Keep layers apart|防止衣物重叠|衣装の重なりを補正|옷 겹침 보정
Wow leg fit|艳羡姿势腿部修正|いいなぁポーズの脚補正|부러움 포즈 다리 보정
Dark|深色|暗色|어둡게
Transparent|透明|透明|투명
Other gender's outfits|另一性别的服装|別の性別の衣装|다른 성별 의상
The outfit version determines the body and poses.|服装款式决定体型和姿势。|衣装のバージョンで体型とポーズが決まります。|의상 버전에 따라 체형과 포즈가 결정됩니다.
Original|原始|オリジナル|기본
Loading…|加载中…|読み込み中…|불러오는 중…
3D uses capture lighting.|3D 使用拍摄光照。|3Dでは撮影時の照明を使います。|3D에서는 촬영 조명을 사용합니다.
`;
  for (const line of rows.trim().split('\n')) {
    const [key, cn, jp, kr] = line.split('|');
    WardrobeLocale.messages[key] = {cn, jp, kr};
  }
  return WardrobeLocale;
})();
