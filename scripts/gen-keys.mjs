// VAPID 키쌍 생성 → 비밀키는 GitHub Secret(VAPID_PRIVATE_KEY)에만 넣는다. 공개키는 서버가 비밀키에서 계산해 data/server.json 으로 공개한다.
import webpush from 'web-push';
const k = webpush.generateVAPIDKeys();
console.log('VAPID_PRIVATE_KEY =', k.privateKey);
console.log('VAPID_PUBLIC_KEY  =', k.publicKey, '(선택: 비워 두면 비밀키에서 계산)');
console.log('\n▶ GitHub 저장소 Settings → Secrets and variables → Actions 에 VAPID_PRIVATE_KEY 를 등록하세요. 키를 저장소에 커밋하지 마세요.');
