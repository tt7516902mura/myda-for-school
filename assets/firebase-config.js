/* Firebase の接続情報。学園ごとに、この中の値だけを書き換える。
 * 手順は docs/SETUP-SCHOOL.md を参照。
 * Firebase コンソールに表示される「import ... from "firebase/app"」付きのコードは貼らない。
 * ブラウザでは読み込めず、全部のボタンが動かなくなる。 */
export const firebaseConfig = {
    apiKey:            "YOUR_API_KEY",
    authDomain:        "YOUR_PROJECT_ID.firebaseapp.com",
    projectId:         "YOUR_PROJECT_ID",
    storageBucket:     "YOUR_PROJECT_ID.firebasestorage.app",
    messagingSenderId: "YOUR_MESSAGING_SENDER_ID",
    appId:             "YOUR_APP_ID",
    measurementId:     "YOUR_MEASUREMENT_ID"
};
