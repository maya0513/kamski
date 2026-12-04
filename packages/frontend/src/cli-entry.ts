#!/usr/bin/env node
/**
 * `kamski` bin のプロセスエントリ用シム：直接実行されたときに動く
 * ことだけが仕事のファイル。cli.ts と分けてあるのは、CLI のロジック
 * 自体を単体テスト可能（かつカバレッジを汚さない形）に保つため。
 * このシムは、ビルドされた bin 経由で example アプリをビルドする
 * ことでエンドツーエンドに exercised される。
 */
import { main } from "./cli.ts";

process.exitCode = await main(process.argv.slice(2));
