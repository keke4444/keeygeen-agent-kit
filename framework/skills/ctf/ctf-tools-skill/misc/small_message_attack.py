import math


def integer_nth_root(x, n):
    """
    计算整数x的n次方根（向下取整）
    使用二分查找算法
    """
    if x < 0:
        raise ValueError("x must be non-negative")
    if n <= 0:
        raise ValueError("n must be positive")

    # 特殊情况处理
    if x == 0:
        return 0
    if n == 1:
        return x

    # 确定搜索范围
    low, high = 0, 1
    while high ** n <= x:
        low = high
        high *= 2
        # 防止无限循环
        if high < low:
            high = x + 1
            break

    # 二分查找
    while low < high:
        mid = (low + high) // 2
        mid_power = mid ** n

        if mid_power < x:
            low = mid + 1
        elif mid_power > x:
            high = mid
        else:
            return mid, True

    return low - 1, (low - 1) ** n == x


def small_plaintext_attack(e, n, c, max_k=1000):
    """
    执行RSA小明文攻击

    参数:
    e: 公钥指数
    n: 模数
    c: 密文
    max_k: 最大尝试的k值 (用于扩展攻击)

    返回:
    成功时返回解密后的明文，失败时返回None
    """
    # 检查是否满足基本条件: c = m^e (没有模运算)
    # 尝试直接计算e次方根
    try:
        m, exact = integer_nth_root(c, e)
        if exact:
            # 转换为字节
            byte_length = (m.bit_length() + 7) // 8
            return m.to_bytes(byte_length, 'big')
    except:
        pass

    # 如果基本攻击失败，尝试扩展版本: c = m^e - k*n
    # 对于较小的k值，我们可以尝试计算(c + k*n)的e次方根
    for k in range(1, max_k + 1):
        try:
            # 计算c + k*n
            candidate = c + k * n

            # 检查是否为完全e次方
            m, exact = integer_nth_root(candidate, e)
            if exact:
                # 转换为字节
                byte_length = (m.bit_length() + 7) // 8
                return m.to_bytes(byte_length, 'big')
        except:
            continue

    # 如果所有尝试都失败
    return None
#
e=3
n=18970053728616609366458286067731288749022264959158403758357985915393383117963693827568809925770679353765624810804904382278845526498981422346319417938434861558291366738542079165169736232558687821709937346503480756281489775859439254614472425017554051177725143068122185961552670646275229009531528678548251873421076691650827507829859299300272683223959267661288601619845954466365134077547699819734465321345758416957265682175864227273506250707311775797983409090702086309946790711995796789417222274776215167450093735639202974148778183667502150202265175471213833685988445568819612085268917780718945472573765365588163945754761
c=150409620528139732054476072280993764527079006992643377862720337847060335153837950368208902491767027770946661
print(small_plaintext_attack(e, n, c, max_k=1000))