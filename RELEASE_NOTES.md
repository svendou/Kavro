# Kavro v0.7.28

- 修复 Redis 大体积（>64KB）Gzip / Zlib 压缩缓存解压流死锁问题，现可秒级自动解压并高亮展示完整 JSON。
- 将 Redis 字符串值读取上限提升至 2 MB，并补充大体积 Gzip 自动解压回归测试。
