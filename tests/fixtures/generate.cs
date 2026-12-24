#:package Daqifi.Core@2.4.0
#:property PublishAot=false
// Writes the byte streams the tests use, encoded by Google.Protobuf with Daqifi.Core's own message class:
//   dotnet run generate.cs
// stream.bin    2,000 stream messages, 16 inputs, from the formula in protocol.test.ts
// masked.bin    300 messages with one input missing now and then (field 76), some with digital data
// status.bin    the reply to SYSTem:SYSInfoPB?, with the CR LF the board puts behind it
using Google.Protobuf;
using Daqifi.Core.Communication.Messages;

static byte[] Join(IEnumerable<DaqifiOutMessage> messages)
{
    using var stream = new MemoryStream();
    foreach (var message in messages) message.WriteDelimitedTo(stream);
    return stream.ToArray();
}

static int Code(int sample, int channel) => (sample * 37 + channel * 401) % 4096;

File.WriteAllBytes("stream.bin", Join(Enumerable.Range(0, 2000).Select(n =>
{
    // Starts just below the wrap of the 32-bit counter.
    var message = new DaqifiOutMessage { MsgTimeStamp = unchecked(4_294_000_000u + (uint)n * 42_000u) };
    for (var c = 0; c < 16; c++) message.AnalogInData.Add(Code(n, c));
    return message;
})));

File.WriteAllBytes("masked.bin", Join(Enumerable.Range(0, 300).Select(n =>
{
    var message = new DaqifiOutMessage { MsgTimeStamp = 1_000_000u + (uint)n * 42_000u };
    var mask = n % 10 == 9 ? 0xFFu & ~(1u << (n / 10 % 8)) : 0xFFu;
    for (var c = 0; c < 8; c++) if ((mask >> c & 1) == 1) message.AnalogInData.Add(Code(n, c));
    if (mask != 0xFF) message.AnalogInDataMask = mask;
    if (n % 3 == 0)
    {
        message.DigitalData = ByteString.CopyFrom((byte)n, (byte)(n >> 8));
        message.DigitalPortDir = ByteString.CopyFrom(0xFF, 0xFF);
    }
    return message;
})));

var status = new DaqifiOutMessage
{
    MsgTimeStamp = 123456789, DeviceStatus = 1, PwrStatus = 3, BattStatus = 92, TempStatus = -4,
    TimestampFreq = 42_000_000, AnalogInPortNum = 16, AnalogInPortNumPriv = 8, AnalogInRes = 4096, AnalogInResPriv = 4096,
    AnalogInPortRse = ByteString.CopyFrom(0xFF, 0xFF), AnalogInPortEnabled = ByteString.CopyFrom(0x05, 0x80),
    DigitalPortNum = 16, DigitalPortDir = ByteString.CopyFrom(0, 0),
    IpAddr = ByteString.CopyFrom(192, 0, 2, 42), MacAddr = ByteString.CopyFrom(0, 0x1E, 0xC0, 0x11, 0x22, 0x33),
    HostName = "DAQIFI", FriendlyDeviceName = "Bench 3", Ssid = "lab", DevicePort = 9760,
    DevicePn = "Nq1", DeviceHwRev = "2.0.0", DeviceFwRev = "3.10.0", DeviceSn = 0x7E28000000000123,
    StreamTimerFreq = 10_500_000,
};
for (var c = 0; c < 16; c++)
{
    status.AnalogInPortRange.Add(5f);
    status.AnalogInIntScaleM.Add(1f);
    status.AnalogInCalM.Add(1f + c * 0.001f);
    status.AnalogInCalB.Add(c * -0.002f);
}
using var reply = new MemoryStream();
status.WriteDelimitedTo(reply);
reply.Write("\r\n"u8);
File.WriteAllBytes("status.bin", reply.ToArray());
