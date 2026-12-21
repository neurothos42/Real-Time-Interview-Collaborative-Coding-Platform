import com.interviewplatform.backend.candidate.codegen.*;
import com.interviewplatform.backend.importer.parser.*;
import com.interviewplatform.backend.model.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

public class Harness {
    static String b64(String s) { return s == null ? "-" : "+" + Base64.getEncoder().encodeToString(s.getBytes(StandardCharsets.UTF_8)); }
    static String d64(String s) { return s.equals("-") ? null : new String(Base64.getDecoder().decode(s.substring(1)), StandardCharsets.UTF_8); }
    static String desc(ExecutionMetadata m) {
        if (m == null) return "<nullmeta>";
        return m.getClassName() + "|" + m.getMethodName() + "|" + m.getReturnType() + "|" + m.getParameterTypes() + "|" + m.getParameterNames();
    }
    // copied from QuestionDataLoader
    static Example parseExample(String text) {
        Example example = new Example();
        String input = "", output = "", explanation = "";
        if (text.contains("Input:")) {
            int start = text.indexOf("Input:") + 6;
            int end = text.contains("Output:") ? text.indexOf("Output:") : text.length();
            input = text.substring(start, end).trim();
        }
        if (text.contains("Output:")) {
            int start = text.indexOf("Output:") + 7;
            int end = text.contains("Explanation:") ? text.indexOf("Explanation:") : text.length();
            output = text.substring(start, end).trim();
        }
        if (text.contains("Explanation:")) explanation = text.substring(text.indexOf("Explanation:") + 12).trim();
        example.setInput(input); example.setOutput(output); example.setExplanation(explanation);
        return example;
    }
    public static void main(String[] a) throws Exception {
        BufferedReader r = new BufferedReader(new InputStreamReader(new FileInputStream(a[0]), StandardCharsets.UTF_8));
        PrintWriter w = new PrintWriter(new OutputStreamWriter(new FileOutputStream(a[1]), StandardCharsets.UTF_8));
        JavaSignatureParser sp = new JavaSignatureParser();
        ExampleParser ep = new ExampleParser();
        JavaDriverGenerator jg = new JavaDriverGenerator();
        PythonDriverGenerator pg = new PythonDriverGenerator();
        CppDriverGenerator cg = new CppDriverGenerator();
        String line;
        while ((line = r.readLine()) != null) {
            String[] f = line.split("\t", -1);
            String javaCode = d64(f[0]), pyCode = d64(f[1]), cppCode = d64(f[2]);
            String exTexts = d64(f[3]);
            List<Example> examples = new ArrayList<>();
            if (exTexts != null && !exTexts.isEmpty()) for (String t : exTexts.split("\u0000", -1)) examples.add(parseExample(t.substring(1)));
            List<TestCase> tcs = ep.parse(examples);
            ExecutionMetadata meta = javaCode != null ? sp.parse(javaCode) : null;
            StringBuilder tcd = new StringBuilder();
            for (TestCase t : tcs) tcd.append(t.getInput()).append("=>").append(t.getArguments()).append("=>").append(t.getExpectedOutput()).append("##");
            List<String> out = new ArrayList<>();
            out.add(desc(meta)); out.add(tcd.toString());
            out.add(javaCode != null ? jg.generate(javaCode, meta, tcs) : null);
            out.add(pyCode != null ? pg.generate(pyCode, meta, tcs) : null);
            out.add(cppCode != null ? cg.generate(cppCode, meta, tcs) : null);
            // null-metadata variants exercise the extract* fallbacks
            out.add(javaCode != null ? jg.generate(javaCode, null, tcs) : null);
            out.add(pyCode != null ? pg.generate(pyCode, null, tcs) : null);
            out.add(cppCode != null ? cg.generate(cppCode, null, tcs) : null);
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < out.size(); i++) { if (i > 0) sb.append('\t'); sb.append(b64(out.get(i))); }
            w.println(sb);
        }
        w.flush(); w.close();
    }
}
